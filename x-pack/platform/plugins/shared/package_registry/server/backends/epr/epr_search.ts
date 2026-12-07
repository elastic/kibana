/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import semver from 'semver';
import type { RegistryPackageVersion, RegistryReader } from '../../types';

interface EprSearchItem {
  name: string;
  version: string;
  download: string;
  signature_path?: string;
}

/**
 * Lists the package versions that match the Kibana version, highest first. The locator holds
 * the registry paths of the zip and, when there is one, its signature.
 */
export const searchPackageVersions = async (
  {
    registryUrl,
    packageName,
    kibanaVersion,
  }: { registryUrl: string; packageName: string; kibanaVersion: string },
  { read, signal }: { read: RegistryReader; signal?: AbortSignal }
): Promise<RegistryPackageVersion[]> => {
  const url = new URL('search', `${registryUrl.replace(/\/+$/, '')}/`);
  url.searchParams.set('package', packageName);
  url.searchParams.set('all', 'true');
  // EPR treats every version below 1.0.0 as a prerelease.
  url.searchParams.set('prerelease', 'true');
  url.searchParams.set('kibana.version', kibanaVersion);
  const items: EprSearchItem[] = JSON.parse((await read(url.href, { signal })).toString('utf8'));
  return items
    .filter(({ name, version }) => name === packageName && semver.valid(version) !== null)
    .map(({ name, version, download, signature_path: signaturePath }) => ({
      name,
      version,
      locator: signaturePath ? { download, signaturePath } : { download },
    }))
    .sort((a, b) => semver.rcompare(a.version, b.version));
};
