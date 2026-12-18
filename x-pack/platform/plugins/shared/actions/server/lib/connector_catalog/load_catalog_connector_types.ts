/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionTypeRegistry } from '../../action_type_registry';
import { ensureSufficientLicense } from '../ensure_sufficient_license';
import { isExactSpecVersion, parseSpecVersion } from '../resolve_connector_spec_version';
import { getErrorMessage } from './get_error_message';
import type {
  CatalogActionType,
  CatalogDefinitionRef,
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

const compareSpecVersions = (left: string, right: string): number => {
  const { major: leftMajor = 0, minor: leftMinor = 0 } = parseSpecVersion(left) ?? {};
  const { major: rightMajor = 0, minor: rightMinor = 0 } = parseSpecVersion(right) ?? {};
  return leftMajor - rightMajor || leftMinor - rightMinor;
};

// The registry holds 1 type per connector id. Trying the newest version first registers it, and the
// older ones are skipped, unless the newest fails to build.
const newestFirst = (definitions: StoredCatalogDefinition[]): StoredCatalogDefinition[] =>
  [...definitions].sort((left, right) => compareSpecVersions(right.version, left.version));

/** Builds and attempts to register every stored catalog definition. Returns the registered count. */
export const loadCatalogConnectorTypes = async ({
  storage,
  actionTypeRegistry,
  buildType,
  logger,
  signal,
}: {
  storage: Pick<ConnectorCatalogStorage, 'getManifest' | 'getDefinitions'>;
  actionTypeRegistry: Pick<ActionTypeRegistry, 'has' | 'register'>;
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

  const definitions = newestFirst(await storage.getDefinitions(rows, { signal }));

  let registered = 0;
  for (const definition of definitions) {
    // A result that arrives after the timeout must not register anything.
    if (signal.aborted) {
      return registered;
    }
    const { connectorId, version } = definition;
    try {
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
