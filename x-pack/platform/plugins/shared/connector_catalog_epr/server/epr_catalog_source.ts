/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { CatalogSource } from '@kbn/actions-plugin/server';
import type { PackageRegistryClient } from '@kbn/package-registry-plugin/server';

// The catalog sits in this folder of the package, in the same layout as the remote catalog.
export const CATALOG_ROOT = 'catalog/';
export const CATALOG_MANIFEST_PATH = 'manifest.json';

export interface EprCatalogSourceOptions {
  /** From the package registry plugin, reading through the actions network settings. */
  client: PackageRegistryClient;
  packageName: string;
  maxUnpackedBytes: number;
  logger: Logger;
}

interface LoadedCatalog {
  version: string;
  files: Map<string, Buffer>;
}

const readManifestCatalogVersion = (raw: string): unknown => {
  try {
    const manifest: unknown = JSON.parse(raw);
    return typeof manifest === 'object' && manifest !== null && 'catalogVersion' in manifest
      ? manifest.catalogVersion
      : undefined;
  } catch {
    // The sync step reports a manifest that is not valid JSON.
    return undefined;
  }
};

/**
 * Reads the connector catalog from an EPR package. `getManifest` takes the latest version that
 * supports this Kibana; the package registry plugin requires its signature to verify against
 * Elastic's key, as Fleet checks it. The definitions and assets come from that same package,
 * and the actions plugin checks them against their hashes in the manifest.
 */
export const createEprCatalogSource = ({
  client,
  packageName,
  maxUnpackedBytes,
  logger,
}: EprCatalogSourceOptions): CatalogSource => {
  const { registryUrl } = client;
  let current: LoadedCatalog | undefined;

  const loadLatestCatalog = async (signal?: AbortSignal): Promise<LoadedCatalog> => {
    const [latest] = await client.listVersions(packageName, { signal });
    if (!latest) {
      throw new Error(`No version of ${packageName} on ${registryUrl} supports this Kibana`);
    }
    const { version, files, verification } = await client.getPackage(latest, {
      include: (path) => path.startsWith(CATALOG_ROOT),
      maxUnpackedBytes,
      // Unlike Fleet, a package that cannot be verified is refused, not used as "unknown".
      verification: 'required',
      signal,
    });
    const catalogFiles = new Map(
      [...files].map(([path, content]) => [path.slice(CATALOG_ROOT.length), content])
    );
    const signedBy = verification.status === 'verified' ? verification.keyId : 'unknown';
    logger.info(
      `Loaded ${packageName}-${version} from ${registryUrl}: ${catalogFiles.size} catalog file(s), package signed by key ${signedBy}`
    );
    return { version, files: catalogFiles };
  };

  const readFile = (path: string): Buffer => {
    if (!current) {
      throw new Error('Read the connector catalog manifest before its files');
    }
    const file = current.files.get(path);
    if (!file) {
      throw new Error(`${packageName}-${current.version} has no catalog file "${path}"`);
    }
    return file;
  };

  return {
    getManifest: async ({ signal } = {}) => {
      current = undefined;
      const loaded = await loadLatestCatalog(signal);
      current = loaded;
      const raw = readFile(CATALOG_MANIFEST_PATH).toString('utf8');
      // Binds the signed package version to the catalog, so a newer package is always a newer catalog.
      const catalogVersion = readManifestCatalogVersion(raw);
      if (catalogVersion !== loaded.version) {
        throw new Error(
          `The catalogVersion of ${packageName}-${loaded.version} must be "${loaded.version}", got ${JSON.stringify(catalogVersion)}`
        );
      }
      return raw;
    },
    getDefinition: async ({ path }) => readFile(path).toString('utf8'),
    getAsset: async ({ path }) => readFile(path),
  };
};
