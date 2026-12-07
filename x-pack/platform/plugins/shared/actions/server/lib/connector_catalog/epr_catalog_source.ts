/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../../actions_config';
import { createCatalogHttpClient } from './catalog_http_client';
import {
  CATALOG_MANIFEST_FILE_NAME,
  CATALOG_PACKAGE_MAX_ENTRIES,
  CATALOG_PACKAGE_MAX_UNCOMPRESSED_BYTES,
} from './constants';
import { downloadPackage, findLatestPackage } from './epr_package_client';
import { readCatalogPackage } from './read_catalog_package';
import type { CatalogRequestOptions, CatalogSource } from './types';

interface LoadedPackage {
  packageId: string;
  files: Map<string, Buffer>;
}

// One source serves one sync run. The package is downloaded once and read from memory.
export const createEprCatalogSource = ({
  registryUrl,
  packageName,
  kibanaVersion,
  timeoutMs,
  maxResponseBytes,
  configurationUtilities,
  logger,
}: {
  registryUrl: string;
  packageName: string;
  kibanaVersion: string;
  timeoutMs: number;
  maxResponseBytes: number;
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}): CatalogSource => {
  const httpClient = createCatalogHttpClient({
    timeoutMs,
    maxResponseBytes,
    configurationUtilities,
    logger,
  });
  let loading: Promise<LoadedPackage> | undefined;

  const load = async (options?: CatalogRequestOptions): Promise<LoadedPackage> => {
    const { version, downloadPath } = await findLatestPackage(
      { httpClient, registryUrl, packageName, kibanaVersion },
      options
    );
    const zip = await downloadPackage({ httpClient, registryUrl, downloadPath }, options);
    const files = await readCatalogPackage(zip, {
      packageName,
      version,
      maxEntries: CATALOG_PACKAGE_MAX_ENTRIES,
      maxUncompressedBytes: CATALOG_PACKAGE_MAX_UNCOMPRESSED_BYTES,
    });
    logger.debug(
      `Loaded connector catalog package ${packageName} ${version} (${zip.length} bytes, ${files.size} files)`
    );
    return { packageId: `${packageName}-${version}`, files };
  };

  const getPackage = (options?: CatalogRequestOptions): Promise<LoadedPackage> => {
    if (!loading) {
      const current = load(options);
      loading = current;
      // A failed load is not cached.
      current.catch(() => {
        if (loading === current) {
          loading = undefined;
        }
      });
    }
    return loading;
  };

  const readFile = async (path: string, options?: CatalogRequestOptions): Promise<Buffer> => {
    const { packageId, files } = await getPackage(options);
    const file = files.get(path);
    if (!file) {
      throw new Error(`Connector catalog file "${path}" is missing from package ${packageId}`);
    }
    return file;
  };

  return {
    getManifest: async (options) =>
      (await readFile(CATALOG_MANIFEST_FILE_NAME, options)).toString('utf8'),
    getDefinition: async ({ path }, options) => (await readFile(path, options)).toString('utf8'),
    getAsset: ({ path }, options) => readFile(path, options),
  };
};
