/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { Key } from 'openpgp';
import type { CatalogVerifier } from './types';

// Loaded lazily, same as Fleet does: only a node with the catalog enabled pays for it.
const loadOpenpgp = () => import('openpgp');

const SHA256_PREFIX = 'sha256:';

// Production armored OpenPGP public keys for the catalog manifest, the same signing setup as
// Elastic's other packages. 2 keys can be listed during a rotation. The production key is
// produced outside this plan, so the list is empty for now.
export const CATALOG_PUBLIC_KEYS: readonly string[] = [];

const sha256 = (content: string | Buffer): string =>
  createHash('sha256').update(content).digest('hex');

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readPublicKeys = async (armoredKeys: readonly string[]): Promise<Key[]> => {
  const openpgp = await loadOpenpgp();
  return Promise.all(
    armoredKeys.map(async (armoredKey, index) => {
      let key: Key;
      try {
        key = await openpgp.readKey({ armoredKey });
      } catch (error) {
        throw new Error(
          `Connector catalog public key ${index + 1} is not an armored OpenPGP key: ${errorMessage(
            error
          )}`
        );
      }
      if (key.isPrivate()) {
        throw new Error(`Connector catalog public key ${index + 1} is a private key`);
      }
      return key;
    })
  );
};

/**
 * Checks the detached OpenPGP signature of the manifest against the trusted public keys, then
 * each definition and asset against its sha256 in the manifest. Used for every source, and again
 * when the stored catalog is loaded.
 */
export const createSignedCatalogVerifier = ({
  publicKeys,
}: {
  publicKeys: readonly string[];
}): CatalogVerifier => {
  let keys: Promise<Key[]> | undefined;

  return {
    verifyManifest: async (raw, signature) => {
      if (publicKeys.length === 0) {
        throw new Error('No public key is configured to check the connector catalog manifest');
      }
      if (!signature) {
        throw new Error('The connector catalog manifest has no signature');
      }
      const openpgp = await loadOpenpgp();
      keys ??= readPublicKeys(publicKeys);
      const verificationKeys = await keys;

      let detachedSignature;
      try {
        detachedSignature = await openpgp.readSignature({ armoredSignature: signature });
      } catch (error) {
        throw new Error(
          `The connector catalog manifest signature is not an armored OpenPGP signature: ${errorMessage(
            error
          )}`
        );
      }
      // Signed as binary, so the bytes are checked exactly as stored. A plain Uint8Array, not a
      // Buffer: openpgp checks `instanceof Uint8Array`, which fails for a Buffer from another realm
      // (as in Kibana's jsdom integration tests).
      const message = await openpgp.createMessage({
        binary: Uint8Array.from(Buffer.from(raw, 'utf8')),
      });
      const { signatures } = await openpgp.verify({
        message,
        signature: detachedSignature,
        verificationKeys,
      });
      const results = await Promise.all(
        signatures.map(({ verified }) =>
          verified.then(
            () => true,
            () => false
          )
        )
      );
      if (!results.includes(true)) {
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
