/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionTypeRegistry } from '../../action_type_registry';
import type { CatalogIconStore } from './catalog_icon_store';
import { ensureSufficientLicense } from '../ensure_sufficient_license';
import {
  compareDefinitionVersions,
  isDefinitionVersion,
  toSpecVersionPin,
} from '../resolve_connector_spec_version';
import { getErrorMessage } from './get_error_message';
import { parseSha256 } from './parse_catalog_manifest';
import type {
  CatalogActionType,
  CatalogDefinitionRef,
  ConnectorCatalogStorage,
  StoredCatalogDefinition,
} from './types';

/** The registry methods the loader needs to register versioned catalog types. */
export type CatalogActionTypeRegistry = Pick<
  ActionTypeRegistry,
  'has' | 'isVersioned' | 'hasVersion' | 'registerNewVersion' | 'markUnbuildableVersion'
>;

const INVALID_VERSION_REASON =
  'version is not a valid "major.minor.patch" version with a major of 1 or higher';

interface ParsedManifest {
  rows: CatalogDefinitionRef[];
  /** Icon asset hash per connector id, from `typeMetadata[id].icon.contentHash`. */
  iconHashes: Map<string, string>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const parseIconHashes = (typeMetadata: unknown): Map<string, string> => {
  const hashes = new Map<string, string>();
  if (!isRecord(typeMetadata)) {
    return hashes;
  }
  for (const [id, metadata] of Object.entries(typeMetadata)) {
    const icon = isRecord(metadata) ? metadata.icon : undefined;
    const sha256 = isRecord(icon) ? parseSha256(icon.contentHash) : undefined;
    if (sha256) {
      hashes.set(id, sha256);
    }
  }
  return hashes;
};

const parseManifest = (raw: string, logger: Logger): ParsedManifest => {
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    logger.warn(`Connector catalog manifest is not valid JSON: ${getErrorMessage(error)}`);
    return { rows: [], iconHashes: new Map() };
  }

  const connectors = isRecord(manifest) ? manifest.connectors : undefined;
  if (!Array.isArray(connectors)) {
    return { rows: [], iconHashes: new Map() };
  }

  const rows = connectors.flatMap((row: unknown) => {
    if (!isRecord(row)) {
      return [];
    }
    const { id, version } = row;
    if (typeof id !== 'string' || id === '') {
      return [];
    }
    if (typeof version !== 'string' || !isDefinitionVersion(version)) {
      logger.warn(`Skipping catalog connector "${id}": ${INVALID_VERSION_REASON}.`);
      return [];
    }
    return [{ id, version }];
  });
  return {
    rows,
    iconHashes: parseIconHashes(isRecord(manifest) ? manifest.typeMetadata : undefined),
  };
};

/** Keeps, for each connector id and major.minor, only the row with the highest patch. */
const selectHighestPatchRows = (rows: CatalogDefinitionRef[]): CatalogDefinitionRef[] => {
  const highest = new Map<string, CatalogDefinitionRef>();
  for (const row of rows) {
    const key = `${row.id}@${toSpecVersionPin(row.version)}`;
    const current = highest.get(key);
    if (!current || compareDefinitionVersions(row.version, current.version) > 0) {
      highest.set(key, row);
    }
  }
  return [...highest.values()];
};

const readIcons = async ({
  storage,
  iconHashes,
  connectorIds,
  logger,
  signal,
}: {
  storage: Pick<ConnectorCatalogStorage, 'getAssets'>;
  iconHashes: Map<string, string>;
  connectorIds: Set<string>;
  logger: Logger;
  signal: AbortSignal;
}): Promise<Map<string, Buffer>> => {
  const icons = new Map<string, Buffer>();
  const wanted = [...iconHashes].filter(([id]) => connectorIds.has(id));
  if (wanted.length === 0) {
    return icons;
  }

  const assets = await storage.getAssets([...new Set(wanted.map(([, sha256]) => sha256))], {
    signal,
  });
  const bytesByHash = new Map<string, Buffer>();
  for (const { sha256, content } of assets) {
    const bytes = typeof content === 'string' ? Buffer.from(content, 'base64') : undefined;
    if (bytes && bytes.length > 0) {
      bytesByHash.set(sha256, bytes);
    }
  }

  for (const [id, sha256] of wanted) {
    const bytes = bytesByHash.get(sha256);
    if (bytes) {
      icons.set(id, bytes);
    } else {
      logger.warn(
        `Skipping icon of catalog connector "${id}": asset "${sha256}" is missing or empty.`
      );
    }
  }
  return icons;
};

/**
 * Builds the highest patch of each stored `major.minor` of a catalog definition and registers it on
 * one versioned type per id. A lower patch never runs, so it is not built.
 * Versions that fail to build are marked unbuildable. Returns the count of newly registered type ids.
 */
export const loadCatalogConnectorTypes = async ({
  storage,
  actionTypeRegistry,
  iconStore,
  buildType,
  logger,
  signal,
}: {
  storage: Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions' | 'getAssets'>;
  actionTypeRegistry: CatalogActionTypeRegistry;
  iconStore: CatalogIconStore;
  buildType: (definition: StoredCatalogDefinition) => CatalogActionType;
  logger: Logger;
  signal: AbortSignal;
}): Promise<number> => {
  if (signal.aborted) {
    return 0;
  }

  const manifest = await storage.getManifest({ signal });
  if (signal.aborted) {
    return 0;
  }
  if (manifest?.raw === undefined) {
    return 0;
  }

  const { rows, iconHashes } = parseManifest(manifest.raw, logger);
  if (rows.length === 0) {
    return 0;
  }

  const definitions = await storage.getDefinitions(selectHighestPatchRows(rows), { signal });

  let registered = 0;
  for (const definition of definitions) {
    // A result that arrives after the timeout must not register anything.
    if (signal.aborted) {
      return registered;
    }
    const { connectorId, version } = definition;
    const skip = (reason: string) =>
      logger.warn(`Skipping catalog connector "${connectorId}" version ${version}: ${reason}`);

    if (!isDefinitionVersion(version)) {
      skip(`${INVALID_VERSION_REASON}.`);
      continue;
    }
    if (actionTypeRegistry.hasVersion(connectorId, version)) {
      skip('version is already loaded.');
      continue;
    }

    let typeId = connectorId;
    try {
      const actionType = buildType(definition);
      typeId = actionType.id;
      if (actionTypeRegistry.has(typeId) && !actionTypeRegistry.isVersioned(typeId)) {
        skip(`type "${typeId}" is already registered.`);
        continue;
      }
      if (actionTypeRegistry.hasVersion(typeId, version)) {
        skip('version is already loaded.');
        continue;
      }
      ensureSufficientLicense(actionType);
      const isNewType = !actionTypeRegistry.has(typeId);
      actionTypeRegistry.registerNewVersion(actionType, version);
      if (isNewType) {
        registered++;
      }
    } catch (error) {
      skip(getErrorMessage(error));
      // An in-tree type is never versioned, so a failed row must not mark it.
      if (!actionTypeRegistry.has(typeId) || actionTypeRegistry.isVersioned(typeId)) {
        actionTypeRegistry.markUnbuildableVersion(typeId, version);
      }
    }
  }

  if (signal.aborted) {
    return registered;
  }

  // Icons are optional and read last: a failed or slow read must not stop the types from loading.
  try {
    const icons = await readIcons({
      storage,
      iconHashes,
      connectorIds: new Set(
        rows.map(({ id }) => id).filter((id) => actionTypeRegistry.isVersioned(id))
      ),
      logger,
      signal,
    });
    if (!signal.aborted) {
      iconStore.replaceAll(icons);
    }
  } catch (error) {
    if (!signal.aborted) {
      logger.warn(`Failed to load connector catalog icons: ${getErrorMessage(error)}`);
    }
  }
  return registered;
};
