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
import {
  CATALOG_MANIFEST_FILE_NAME,
  CATALOG_PACKAGE_MAX_ENTRIES,
  CATALOG_PACKAGE_ROOT,
} from './constants';
import type { CatalogRequestOptions, CatalogSource } from './types';

interface LoadedPackage {
  packageId: string;
  opened: OpenedPackage;
  /** Paths relative to the catalog folder of the package. */
  paths: Set<string>;
}

const CATALOG_FOLDER = `${CATALOG_PACKAGE_ROOT}/`;

/**
 * Reads the connector catalog from 1 EPR package, through the package registry plugin. The
 * plugin lists the versions that support this Kibana, and checks the package signature against
 * Elastic's key before anything is unpacked. One source serves one sync run: the package is
 * fetched once, and its files are read on demand.
 */
export const createEprCatalogSource = ({
  client,
  packageName,
  maxUnpackedBytes,
  logger,
}: {
  /** Created with the actions reader, so the actions proxy, TLS and size limits apply. */
  client: PackageRegistryClient;
  packageName: string;
  /** Bounds the total size of the files read from the package. */
  maxUnpackedBytes: number;
  logger: Logger;
}): CatalogSource => {
  const memoizeUntilFailure = <T>(
    run: (options?: CatalogRequestOptions) => Promise<T>
  ): ((options?: CatalogRequestOptions) => Promise<T>) => {
    let cached: Promise<T> | undefined;
    return (options) => {
      if (cached) {
        return cached;
      }
      const current = run(options);
      cached = current;
      current.catch(() => {
        if (cached === current) {
          cached = undefined;
        }
      });
      return current;
    };
  };

  const getLatestPackage = memoizeUntilFailure(
    async ({ signal } = {}): Promise<RegistryPackageVersion> => {
      const [latest] = await client.listVersions(packageName, { signal });
      if (!latest) {
        throw new Error(
          `No version of package "${packageName}" in ${client.location} supports this Kibana`
        );
      }
      return latest;
    }
  );

  const getPackage = memoizeUntilFailure(async (options): Promise<LoadedPackage> => {
    const latest = await getLatestPackage(options);
    const opened = await client.openPackage(latest, {
      // Unlike Fleet, a package that cannot be verified is refused, not used as "unknown".
      verification: 'required',
      maxUnpackedBytes,
      signal: options?.signal,
    });
    const files = opened.listFiles();
    if (files.length > CATALOG_PACKAGE_MAX_ENTRIES) {
      throw new Error(
        `The connector catalog package has more than ${CATALOG_PACKAGE_MAX_ENTRIES} files`
      );
    }
    const paths = new Set(
      files
        .filter((path) => path.startsWith(CATALOG_FOLDER))
        .map((path) => path.slice(CATALOG_FOLDER.length))
    );
    const { version, verification } = opened;
    const signedBy = verification.status === 'verified' ? verification.keyId : 'unknown';
    logger.debug(
      `Loaded connector catalog package ${packageName} ${version} from ${client.location} (${paths.size} catalog files, signed by key ${signedBy})`
    );
    return { packageId: `${packageName}-${version}`, opened, paths };
  });

  const readFile = async (path: string, options?: CatalogRequestOptions): Promise<Buffer> => {
    const { packageId, opened, paths } = await getPackage(options);
    if (!paths.has(path)) {
      throw new Error(`Connector catalog file "${path}" is missing from package ${packageId}`);
    }
    return opened.readFile(`${CATALOG_FOLDER}${path}`);
  };

  return {
    getLatestVersion: async (options) => (await getLatestPackage(options)).version,
    getManifest: async (options) =>
      (await readFile(CATALOG_MANIFEST_FILE_NAME, options)).toString('utf8'),
    getDefinition: async ({ path }, options) => (await readFile(path, options)).toString('utf8'),
    getAsset: ({ path }, options) => readFile(path, options),
  };
};
