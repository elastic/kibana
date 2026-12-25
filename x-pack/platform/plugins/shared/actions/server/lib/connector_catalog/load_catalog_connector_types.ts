/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionTypeRegistry } from '../../action_type_registry';
import { ensureSufficientLicense } from '../ensure_sufficient_license';
import { isExactSpecVersion } from '../resolve_connector_spec_version';
import { getErrorMessage } from './get_error_message';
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const parseManifestRows = (raw: string, logger: Logger): CatalogDefinitionRef[] => {
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    logger.warn(`Connector catalog manifest is not valid JSON: ${getErrorMessage(error)}`);
    return [];
  }

  const rows = isRecord(manifest) ? manifest.connectors : undefined;
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.flatMap((row: unknown) => {
    if (!isRecord(row)) {
      return [];
    }
    const { id, version } = row;
    if (typeof id !== 'string' || id === '') {
      return [];
    }
    if (typeof version !== 'string' || !isExactSpecVersion(version)) {
      logger.warn(`Skipping catalog connector "${id}": ${INVALID_VERSION_REASON}.`);
      return [];
    }
    return [{ id, version }];
  });
};

/**
 * Builds every stored catalog definition and registers each version on one versioned type per id.
 * Versions that fail to build are marked unbuildable. Returns the count of newly registered type ids.
 */
export const loadCatalogConnectorTypes = async ({
  storage,
  actionTypeRegistry,
  buildType,
  logger,
  signal,
}: {
  storage: Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions'>;
  actionTypeRegistry: CatalogActionTypeRegistry;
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

  const rows = parseManifestRows(manifest.raw, logger);
  if (rows.length === 0) {
    return 0;
  }

  const definitions = await storage.getDefinitions(rows, { signal });

  let registered = 0;
  for (const definition of definitions) {
    // A result that arrives after the timeout must not register anything.
    if (signal.aborted) {
      return registered;
    }
    const { connectorId, version } = definition;
    const skip = (reason: string) =>
      logger.warn(`Skipping catalog connector "${connectorId}" version ${version}: ${reason}`);

    if (!isExactSpecVersion(version)) {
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
  return registered;
};
