/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import type { CatalogHttpClient } from './catalog_http_client';
import type { CatalogRequestOptions } from './types';

export interface EprPackageRef {
  version: string;
  downloadPath: string;
}

// Keeps any path prefix of the registry URL and drops the trailing slash.
const getRegistryRoot = (registryUrl: string): string => {
  const url = new URL(registryUrl);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

const isSafeDownloadPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith('/') &&
  !value.includes('\\') &&
  !value.includes('//') &&
  !value.split('/').includes('..');

export const findLatestPackage = async (
  {
    httpClient,
    registryUrl,
    packageName,
    kibanaVersion,
  }: {
    httpClient: CatalogHttpClient;
    registryUrl: string;
    packageName: string;
    kibanaVersion: string;
  },
  options?: CatalogRequestOptions
): Promise<EprPackageRef> => {
  const url = new URL(`${getRegistryRoot(registryUrl)}/search`);
  url.searchParams.set('package', packageName);
  url.searchParams.set('kibana.version', kibanaVersion);
  url.searchParams.set('all', 'true');

  const body = await httpClient.get(url, options);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch {
    throw new Error('The package registry search response is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new Error('The package registry search response is not an array');
  }

  const candidates: EprPackageRef[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const { name, version, download } = item as Record<string, unknown>;
    if (name !== packageName) {
      continue;
    }
    if (typeof version !== 'string' || semver.valid(version) === null) {
      continue;
    }
    if (semver.prerelease(version) !== null) {
      continue;
    }
    if (!isSafeDownloadPath(download)) {
      continue;
    }
    candidates.push({ version, downloadPath: download });
  }

  const [latest] = candidates.sort((a, b) => semver.rcompare(a.version, b.version));
  if (!latest) {
    throw new Error(
      `No version of package "${packageName}" was found in the package registry for Kibana ${kibanaVersion}`
    );
  }
  return latest;
};

export const downloadPackage = async (
  {
    httpClient,
    registryUrl,
    downloadPath,
  }: { httpClient: CatalogHttpClient; registryUrl: string; downloadPath: string },
  options?: CatalogRequestOptions
): Promise<Buffer> => {
  const url = new URL(`${getRegistryRoot(registryUrl)}${downloadPath}`);
  if (url.origin !== new URL(registryUrl).origin) {
    throw new Error('The package download URL is not on the package registry origin');
  }
  return httpClient.get(url, options);
};
