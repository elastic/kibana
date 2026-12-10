/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  OpenedPackage,
  PackageRegistryClient,
  RegistryPackageVersion,
} from '@kbn/package-registry-plugin/server';
import type { CatalogSource } from '../types';

// The catalog sits in this folder of the package, in the same layout as the remote catalog.
export const CATALOG_ROOT = 'catalog/';
export const CATALOG_MANIFEST_PATH = 'manifest.json';

export interface EprCatalogSourceOptions {
  /** From the package registry plugin, reading through the actions network settings. */
  client: PackageRegistryClient;
  packageName: string;
  /** Also takes versions with a prerelease tag, such as dev builds (`1.0.0-dev.<timestamp>`). */
  includePrerelease: boolean;
  maxUnpackedBytes: number;
  logger: Logger;
}

interface LoadedCatalog {
  version: string;
  opened: OpenedPackage;
  /** Paths relative to the catalog folder. */
  paths: Set<string>;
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
  includePrerelease,
  maxUnpackedBytes,
  logger,
}: EprCatalogSourceOptions): CatalogSource => {
  const { location } = client;
  let current: LoadedCatalog | undefined;
  // The version getLatestVersion listed, opened by the next getManifest. Its catalogVersion must
  // equal the package version, so the sync compares it with the stored catalog before a download.
  let listed: RegistryPackageVersion | undefined;

  const findLatest = async (signal?: AbortSignal): Promise<RegistryPackageVersion> => {
    const [latest] = await client.listVersions(packageName, {
      signal,
      includePrerelease,
    });
    if (!latest) {
      throw new Error(`No version of ${packageName} in ${location} supports this Kibana`);
    }
    return latest;
  };

  const loadLatestCatalog = async (signal?: AbortSignal): Promise<LoadedCatalog> => {
    const latest = listed ?? (await findLatest(signal));
    listed = undefined;
    const opened = await client.openPackage(latest, {
      // Unlike Fleet, a package that cannot be verified is refused, not used as "unknown".
      verification: 'required',
      // Bounds the total size of the catalog files read from the package.
      maxUnpackedBytes,
      signal,
    });
    const { version, verification } = opened;
    const paths = new Set(
      opened
        .listFiles()
        .filter((path) => path.startsWith(CATALOG_ROOT))
        .map((path) => path.slice(CATALOG_ROOT.length))
    );
    const signedBy = verification.status === 'verified' ? verification.keyId : 'unknown';
    logger.info(
      `Loaded ${packageName}-${version} from ${location}: ${paths.size} catalog file(s), package signed by key ${signedBy}`
    );
    return { version, opened, paths };
  };

  // Files are read on demand, from the package of the last manifest only.
  const readFile = async (path: string): Promise<Buffer> => {
    if (!current) {
      throw new Error('Read the connector catalog manifest before its files');
    }
    if (!current.paths.has(path)) {
      throw new Error(`${packageName}-${current.version} has no catalog file "${path}"`);
    }
    return current.opened.readFile(`${CATALOG_ROOT}${path}`);
  };

  return {
    getLatestVersion: async ({ signal } = {}) => {
      listed = await findLatest(signal);
      return listed.version;
    },
    getManifest: async ({ signal } = {}) => {
      current = undefined;
      const loaded = await loadLatestCatalog(signal);
      current = loaded;
      const raw = (await readFile(CATALOG_MANIFEST_PATH)).toString('utf8');
      // Binds the signed package version to the catalog, so a newer package is always a newer catalog.
      const catalogVersion = readManifestCatalogVersion(raw);
      if (catalogVersion !== loaded.version) {
        throw new Error(
          `The catalogVersion of ${packageName}-${loaded.version} must be "${loaded.version}", got ${JSON.stringify(catalogVersion)}`
        );
      }
      return raw;
    },
    getDefinition: async ({ path }) => (await readFile(path)).toString('utf8'),
    getAsset: async ({ path }) => readFile(path),
  };
};
