/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import * as openpgp from 'openpgp';
import type { CatalogSigningKeyMock } from './catalog_signing_key.mock';
import { createCatalogSigningKey } from './catalog_signing_key.mock';
import { createSignedCatalogVerifier } from './signed_catalog_verifier';

const sha256 = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

describe('createSignedCatalogVerifier', () => {
  const raw = JSON.stringify({ catalogVersion: '1.0.0', connectors: [] });
  let current: CatalogSigningKeyMock;
  let next: CatalogSigningKeyMock;

  beforeAll(async () => {
    [current, next] = await Promise.all([createCatalogSigningKey(), createCatalogSigningKey()]);
  });

  describe('verifyManifest', () => {
    it('accepts a manifest signed by a trusted key', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.armoredPublicKey] });

      await expect(verifier.verifyManifest(raw, await current.sign(raw))).resolves.toBeUndefined();
    });

    it('accepts either key during a rotation', async () => {
      const verifier = createSignedCatalogVerifier({
        publicKeys: [current.armoredPublicKey, next.armoredPublicKey],
      });

      await expect(verifier.verifyManifest(raw, await current.sign(raw))).resolves.toBeUndefined();
      await expect(verifier.verifyManifest(raw, await next.sign(raw))).resolves.toBeUndefined();
    });

    it('rejects a manifest signed by another key', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.armoredPublicKey] });

      await expect(verifier.verifyManifest(raw, await next.sign(raw))).rejects.toThrow(
        'The connector catalog manifest signature does not verify'
      );
    });

    it('rejects a manifest changed after signing', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.armoredPublicKey] });

      await expect(
        verifier.verifyManifest(raw.replace('1.0.0', '2.0.0'), await current.sign(raw))
      ).rejects.toThrow('The connector catalog manifest signature does not verify');
    });

    it('rejects a manifest without a signature', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.armoredPublicKey] });

      await expect(verifier.verifyManifest(raw, undefined)).rejects.toThrow(
        'The connector catalog manifest has no signature'
      );
    });

    it('rejects a signature that is not armored OpenPGP', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.armoredPublicKey] });

      await expect(verifier.verifyManifest(raw, 'bm90IGEgc2lnbmF0dXJl')).rejects.toThrow(
        'The connector catalog manifest signature is not an armored OpenPGP signature'
      );
    });

    it('rejects every manifest when no key is configured', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [] });

      await expect(verifier.verifyManifest(raw, await current.sign(raw))).rejects.toThrow(
        'No public key is configured to check the connector catalog manifest'
      );
    });

    it('refuses a configured key that is not an OpenPGP public key', async () => {
      const { privateKey } = await openpgp.generateKey({
        type: 'curve25519',
        userIDs: [{ name: 'private' }],
      });

      await expect(
        createSignedCatalogVerifier({ publicKeys: ['not a key'] }).verifyManifest(
          raw,
          await current.sign(raw)
        )
      ).rejects.toThrow('Connector catalog public key 1 is not an armored OpenPGP key');
      await expect(
        createSignedCatalogVerifier({ publicKeys: [privateKey] }).verifyManifest(
          raw,
          await current.sign(raw)
        )
      ).rejects.toThrow('Connector catalog public key 1 is a private key');
    });
  });

  describe('content hashes', () => {
    const yaml = 'id: .a\n';
    const entry = {
      id: '.a',
      version: '1.0',
      path: 'a.yaml',
      contentHash: `sha256:${sha256(yaml)}`,
    };
    const verifier = createSignedCatalogVerifier({ publicKeys: [] });

    it('accepts a definition that matches its hash, in any case', async () => {
      await expect(verifier.verifyDefinition(entry, yaml)).resolves.toBeUndefined();
      await expect(
        verifier.verifyDefinition({ ...entry, contentHash: entry.contentHash.toUpperCase() }, yaml)
      ).resolves.toBeUndefined();
    });

    it('rejects a definition that does not match its hash', async () => {
      await expect(verifier.verifyDefinition(entry, `${yaml}# changed`)).rejects.toThrow(
        '".a" version 1.0 does not match its contentHash'
      );
    });

    it('rejects a definition hash that is not sha256', async () => {
      await expect(
        verifier.verifyDefinition({ ...entry, contentHash: 'md5:abc' }, yaml)
      ).rejects.toThrow('is not a sha256 hash');
    });

    it('checks assets against their sha256', async () => {
      const icon = Buffer.from('<svg/>');

      await expect(
        verifier.verifyAsset({ path: 'icon.svg', sha256: sha256(icon) }, icon)
      ).resolves.toBeUndefined();
      await expect(
        verifier.verifyAsset({ path: 'icon.svg', sha256: sha256('other') }, icon)
      ).rejects.toThrow('Asset "icon.svg" does not match its contentHash');
    });
  });
});
