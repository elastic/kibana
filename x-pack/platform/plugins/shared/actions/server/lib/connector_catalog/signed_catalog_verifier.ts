/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KeyObject } from 'crypto';
import { createHash, createPublicKey, verify } from 'crypto';
import type { CatalogVerifier } from './types';

const SHA256_PREFIX = 'sha256:';

// Production Ed25519 public keys (PEM) for the catalog manifest. 2 keys can be listed during a
// rotation. The production key is produced outside this plan, so the list is empty for now.
export const CATALOG_PUBLIC_KEYS: readonly string[] = [];

const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

const toEd25519Key = (pem: string, index: number): KeyObject => {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Connector catalog public key ${index + 1} is not an Ed25519 key`);
  }
  return key;
};

/**
 * Checks the manifest signature against the trusted public keys, then each definition and asset
 * against its sha256 in the manifest. Used for every source, and again when the stored catalog is loaded.
 */
export const createSignedCatalogVerifier = ({
  publicKeys,
}: {
  publicKeys: readonly string[];
}): CatalogVerifier => {
  const keys = publicKeys.map(toEd25519Key);

  return {
    verifyManifest: async (raw, signature) => {
      if (keys.length === 0) {
        throw new Error('No public key is configured to check the connector catalog manifest');
      }
      if (!signature) {
        throw new Error('The connector catalog manifest has no signature');
      }
      const message = Buffer.from(raw, 'utf8');
      const signatureBytes = Buffer.from(signature.trim(), 'base64');
      if (!keys.some((key) => verify(null, message, key, signatureBytes))) {
        throw new Error('The connector catalog manifest signature does not verify');
      }
    },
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
  };
};
