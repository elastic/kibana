/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import type { Logger } from '@kbn/core/server';
import { getCatalogDefinitionDocId } from './constants';
import { parseCatalogManifest } from './parse_catalog_manifest';
import type {
  CatalogSource,
  CatalogSyncResult,
  CatalogVerifier,
  ConnectorCatalogStorage,
} from './types';

const getStoredCatalogVersion = (raw: string | undefined): string | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  try {
    const { catalogVersion } = JSON.parse(raw) as { catalogVersion?: unknown };
    return typeof catalogVersion === 'string' && catalogVersion !== '' ? catalogVersion : undefined;
  } catch {
    return undefined;
  }
};

export const syncConnectorCatalog = async ({
  source,
  storage,
  verifier,
  maxManifestEntries,
  logger,
  signal,
}: {
  source: CatalogSource;
  storage: ConnectorCatalogStorage;
  verifier: CatalogVerifier;
  maxManifestEntries: number;
  logger: Logger;
  signal: AbortSignal;
}): Promise<CatalogSyncResult> => {
  const options = { signal };
  signal.throwIfAborted();
  // Use the version observed before the download to detect another publisher during this sync.
  const storedManifest = await storage.getManifest(options);
  signal.throwIfAborted();
  const latestVersion = await source.getLatestVersion(options);
  signal.throwIfAborted();
  const storedVersion = getStoredCatalogVersion(storedManifest?.raw);
  if (
    storedVersion !== undefined &&
    semver.valid(storedVersion) !== null &&
    semver.valid(latestVersion) !== null &&
    semver.lte(latestVersion, storedVersion)
  ) {
    if (semver.eq(latestVersion, storedVersion)) {
      logger.debug(`The connector catalog is up to date at version ${storedVersion}.`);
    } else {
      logger.warn(
        `Ignored connector catalog version ${latestVersion} because version ${storedVersion} is already stored.`
      );
    }
    return {
      definitionsCreated: 0,
      assetsCreated: 0,
      manifestReplaced: false,
      manifestUpdateSkipped: false,
    };
  }
  const raw = await source.getManifest(options);
  await verifier.verifyManifest(raw);
  const { catalogVersion, definitions, assets, hasSkippedEntries } = parseCatalogManifest(raw, {
    maxEntries: maxManifestEntries,
    logger,
  });
  if (catalogVersion !== latestVersion) {
    throw new Error(
      `The connector catalog manifest version "${catalogVersion}" does not match the source version "${latestVersion}"`
    );
  }

  signal.throwIfAborted();
  const missingDefinitions = await storage.getMissingDefinitions(
    definitions.map(({ id, version }) => ({ id, version })),
    options
  );
  const missingDefinitionIds = new Set(missingDefinitions.map(getCatalogDefinitionDocId));
  const missingHashes = new Set(
    await storage.getMissingAssets(
      assets.map(({ sha256 }) => sha256),
      options
    )
  );

  let definitionsCreated = 0;
  for (const entry of definitions) {
    if (!missingDefinitionIds.delete(getCatalogDefinitionDocId(entry))) {
      continue;
    }
    signal.throwIfAborted();
    const yaml = await source.getDefinition(entry, options);
    await verifier.verifyDefinition(entry, yaml);
    signal.throwIfAborted();
    const { id, version, contentHash } = entry;
    const { created } = await storage.createDefinition({
      connectorId: id,
      version,
      yaml,
      contentHash,
      catalogVersion,
    });
    definitionsCreated += Number(created);
  }

  let assetsCreated = 0;
  for (const entry of assets) {
    if (!missingHashes.has(entry.sha256)) {
      continue;
    }
    signal.throwIfAborted();
    const content = await source.getAsset(entry, options);
    await verifier.verifyAsset(entry, content);
    signal.throwIfAborted();
    const { created } = await storage.createAsset({
      sha256: entry.sha256,
      content: content.toString('base64'),
    });
    assetsCreated += Number(created);
  }

  signal.throwIfAborted();
  const manifestChanged = storedManifest?.raw !== raw;
  let manifestReplaced = false;
  if (manifestChanged) {
    if (hasSkippedEntries) {
      logger.warn(
        'Skipped publishing the new connector catalog manifest because it contains invalid definitions or icons.'
      );
    } else {
      ({ replaced: manifestReplaced } = await storage.replaceManifest({ raw }, storedManifest));
    }
  }
  return {
    definitionsCreated,
    assetsCreated,
    manifestReplaced,
    manifestUpdateSkipped: manifestChanged && !manifestReplaced,
  };
};
