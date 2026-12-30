/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import semver from 'semver';
import { redactUrl } from '../../redact_url';
import type { RegistryPackageVersion, RegistryReader } from '../../types';

const MAX_PATH_LENGTH = 2048;

// The fields of a /search result that are used. Others are ignored.
const searchResponseSchema = schema.arrayOf(
  schema.object(
    {
      name: schema.string({ maxLength: 256 }),
      version: schema.string({ maxLength: 256 }),
      download: schema.string({ maxLength: MAX_PATH_LENGTH }),
      signature_path: schema.maybe(schema.string({ maxLength: MAX_PATH_LENGTH })),
    },
    { unknowns: 'ignore' }
  ),
  { maxSize: 10_000 }
);

const parseSearchResponse = (body: Buffer, url: string) => {
  try {
    return searchResponseSchema.validate(JSON.parse(body.toString('utf8')));
  } catch (error) {
    throw new Error(
      `The package search ${redactUrl(url)} returned an unexpected response: ${error.message}`
    );
  }
};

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
  // EPR treats every version below 1.0.0 as a prerelease, so it is asked for all of them. The
  // client leaves out versions with a semver prerelease tag unless the consumer asks for them.
  url.searchParams.set('prerelease', 'true');
  url.searchParams.set('kibana.version', kibanaVersion);
  const items = parseSearchResponse(await read(url.href, { signal }), url.href);
  return items
    .filter(({ name, version }) => name === packageName && semver.valid(version) !== null)
    .map(({ name, version, download, signature_path: signaturePath }): RegistryPackageVersion => ({
      name,
      version,
      locator: signaturePath ? { download, signaturePath } : { download },
    }))
    .sort((a, b) => semver.rcompare(a.version, b.version));
};

// The package info response: only its signature path is used.
const packageInfoSchema = schema.object(
  { signature_path: schema.maybe(schema.string({ maxLength: MAX_PATH_LENGTH })) },
  { unknowns: 'ignore' }
);

/**
 * Reads the signature path from `/package/<name>/<version>/`, where Fleet reads it. EPR also
 * lists it in `/search`; this covers a registry that does not.
 */
export const readSignaturePath = async (
  url: string,
  { read, signal }: { read: RegistryReader; signal?: AbortSignal }
): Promise<string | undefined> => {
  const body = await read(url, { signal });
  try {
    return packageInfoSchema.validate(JSON.parse(body.toString('utf8'))).signature_path;
  } catch (error) {
    throw new Error(
      `The package info ${redactUrl(url)} returned an unexpected response: ${error.message}`
    );
  }
};
