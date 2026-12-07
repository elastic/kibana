/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { CatalogVerifier } from '@kbn/actions-plugin/server';

const SHA256_PREFIX = 'sha256:';

const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

/**
 * Checks each definition and asset against the sha256 in the manifest.
 * The manifest itself is trusted because the EPR source returns it only from a package whose
 * signature verified, so `verifyManifest` has nothing left to check.
 */
export const createContentHashVerifier = (): CatalogVerifier => ({
  verifyManifest: async () => {},
  verifyDefinition: async ({ id, version, contentHash }, yaml) => {
    const expected = contentHash.toLowerCase();
    if (!expected.startsWith(SHA256_PREFIX)) {
      throw new Error(`The contentHash of "${id}" version ${version} is not a sha256 hash`);
    }
    if (`${SHA256_PREFIX}${sha256(yaml)}` !== expected) {
      throw new Error(`"${id}" version ${version} does not match its contentHash`);
    }
  },
  verifyAsset: async ({ path, sha256: expected }, content) => {
    if (sha256(content) !== expected.toLowerCase()) {
      throw new Error(`Asset "${path}" does not match its contentHash`);
    }
  },
});
