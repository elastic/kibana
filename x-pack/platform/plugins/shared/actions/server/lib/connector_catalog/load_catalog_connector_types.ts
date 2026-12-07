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
import { CATALOG_MAX_MANIFEST_ENTRIES } from './constants';
import { getErrorMessage } from './get_error_message';
import { parseCatalogManifest } from './parse_catalog_manifest';
import type {
  CatalogActionType,
  CatalogDefinitionRef,
  CatalogManifestDefinitionEntry,
  CatalogVerifier,
  ConnectorCatalogStorage,
  StoredCatalogDefinition,
} from './types';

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
      return [];
    }
    return [{ id, version }];
  });
};

const getKey = ({ id, version }: CatalogDefinitionRef) => `${id}@${version}`;

/** Builds and attempts to register every stored catalog definition. Returns the registered count. */
export const loadCatalogConnectorTypes = async ({
  storage,
  actionTypeRegistry,
  buildType,
  verifier,
  logger,
  signal,
}: {
  storage: Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions'>;
  actionTypeRegistry: Pick<ActionTypeRegistry, 'has' | 'register'>;
  buildType: (definition: StoredCatalogDefinition) => CatalogActionType;
  /** Checks the stored manifest and each stored definition again before anything registers. */
  verifier?: CatalogVerifier;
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

  // The index is not trusted more than the source: a failed check registers nothing.
  let entriesByKey: Map<string, CatalogManifestDefinitionEntry> | undefined;
  if (verifier) {
    await verifier.verifyManifest(manifest.raw, manifest.signature);
    const { definitions } = parseCatalogManifest(manifest.raw, {
      maxEntries: CATALOG_MAX_MANIFEST_ENTRIES,
      logger,
    });
    entriesByKey = new Map(definitions.map((entry) => [getKey(entry), entry]));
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
    try {
      if (entriesByKey) {
        const entry = entriesByKey.get(getKey({ id: connectorId, version }));
        if (!entry) {
          throw new Error('it is not a valid row of the stored manifest');
        }
        await verifier?.verifyDefinition(entry, definition.yaml);
      }
      const actionType = buildType(definition);
      if (actionTypeRegistry.has(actionType.id)) {
        logger.warn(
          `Skipping catalog connector "${connectorId}" version ${version}: type "${actionType.id}" is already registered.`
        );
        continue;
      }
      ensureSufficientLicense(actionType);
      actionTypeRegistry.register(actionType);
      registered++;
    } catch (error) {
      logger.warn(
        `Skipping catalog connector "${connectorId}" version ${version}: ${getErrorMessage(error)}`
      );
    }
  }
  return registered;
};
