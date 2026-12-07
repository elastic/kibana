/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { getCatalogDefinitionDocId } from './constants';
import { getErrorMessage } from './get_error_message';
import { parseCatalogManifest } from './parse_catalog_manifest';
import type {
  CatalogManifestVersion,
  CatalogSource,
  CatalogSyncResult,
  CatalogVerifier,
  CheckCatalogManifestUpdate,
  ConnectorCatalogStorage,
  StoredCatalogManifest,
} from './types';

const parseStoredManifest = (
  stored: StoredCatalogManifest | undefined,
  { maxEntries, logger }: { maxEntries: number; logger: Logger }
): CatalogManifestVersion | undefined => {
  if (stored?.raw === undefined) {
    return undefined;
  }
  try {
    return { raw: stored.raw, parsed: parseCatalogManifest(stored.raw, { maxEntries, logger }) };
  } catch (error) {
    // A stored manifest that no longer parses gives the check nothing to compare with.
    logger.warn(
      `The stored connector catalog manifest cannot be parsed: ${getErrorMessage(error)}`
    );
    return undefined;
  }
};

export const syncConnectorCatalog = async ({
  source,
  storage,
  verifier,
  checkManifestUpdate,
  maxManifestEntries,
  logger,
  signal,
}: {
  source: CatalogSource;
  storage: ConnectorCatalogStorage;
  verifier: CatalogVerifier;
  /** Runs after the manifest is verified and parsed, before any lookup, download, or write. */
  checkManifestUpdate?: CheckCatalogManifestUpdate;
  maxManifestEntries: number;
  logger: Logger;
  signal: AbortSignal;
}): Promise<CatalogSyncResult> => {
  const options = { signal };
  signal.throwIfAborted();
  // Use the version observed before the download to detect another publisher during this sync.
  const storedManifest = await storage.getManifest(options);
  signal.throwIfAborted();
  const raw = await source.getManifest(options);
  const signature = await source.getManifestSignature?.(options);
  await verifier.verifyManifest(raw, signature);
  const parsed = parseCatalogManifest(raw, { maxEntries: maxManifestEntries, logger });
  const { catalogVersion, definitions, assets, hasSkippedEntries } = parsed;
  checkManifestUpdate?.({
    stored: parseStoredManifest(storedManifest, { maxEntries: maxManifestEntries, logger }),
    incoming: { raw, parsed },
  });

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
  // A new signature for the same manifest, after a key rotation, is stored too.
  const manifestChanged = storedManifest?.raw !== raw || storedManifest?.signature !== signature;
  let manifestReplaced = false;
  if (manifestChanged) {
    if (hasSkippedEntries) {
      logger.warn(
        'Skipped publishing the new connector catalog manifest because it contains invalid definitions or icons.'
      );
    } else {
      ({ replaced: manifestReplaced } = await storage.replaceManifest(
        { raw, ...(signature !== undefined && { signature }) },
        storedManifest
      ));
    }
  }
  return {
    definitionsCreated,
    assetsCreated,
    manifestReplaced,
    manifestUpdateSkipped: manifestChanged && !manifestReplaced,
  };
};
