/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash, generateKeyPairSync, sign } from 'crypto';
import { createSignedCatalogVerifier } from './signed_catalog_verifier';

const generateKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { privateKey, pem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
};

const sha256 = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

describe('createSignedCatalogVerifier', () => {
  const current = generateKey();
  const next = generateKey();
  const raw = JSON.stringify({ catalogVersion: '1.0.0', connectors: [] });
  const signWith = ({ privateKey }: ReturnType<typeof generateKey>, message = raw) =>
    sign(null, Buffer.from(message), privateKey).toString('base64');

  describe('verifyManifest', () => {
    it('accepts a manifest signed by a trusted key', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem] });

      await expect(verifier.verifyManifest(raw, signWith(current))).resolves.toBeUndefined();
    });

    it('accepts either key during a rotation', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem, next.pem] });

      await expect(verifier.verifyManifest(raw, signWith(current))).resolves.toBeUndefined();
      await expect(verifier.verifyManifest(raw, signWith(next))).resolves.toBeUndefined();
    });

    it('rejects a manifest signed by another key', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem] });

      await expect(verifier.verifyManifest(raw, signWith(next))).rejects.toThrow(
        'The connector catalog manifest signature does not verify'
      );
    });

    it('rejects a manifest changed after signing', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem] });

      await expect(
        verifier.verifyManifest(raw.replace('1.0.0', '2.0.0'), signWith(current))
      ).rejects.toThrow('The connector catalog manifest signature does not verify');
    });

    it('rejects a manifest without a signature', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem] });

      await expect(verifier.verifyManifest(raw, undefined)).rejects.toThrow(
        'The connector catalog manifest has no signature'
      );
    });

    it('rejects every manifest when no key is configured', async () => {
      const verifier = createSignedCatalogVerifier({ publicKeys: [] });

      await expect(verifier.verifyManifest(raw, signWith(current))).rejects.toThrow(
        'No public key is configured to check the connector catalog manifest'
      );
    });

    it('refuses a key that is not Ed25519', () => {
      const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

      expect(() => createSignedCatalogVerifier({ publicKeys: [pem] })).toThrow(
        'Connector catalog public key 1 is not an Ed25519 key'
      );
    });
  });

  describe('content hashes', () => {
    const verifier = createSignedCatalogVerifier({ publicKeys: [current.pem] });
    const yaml = 'id: .a\n';
    const entry = {
      id: '.a',
      version: '1.0',
      path: 'a.yaml',
      contentHash: `sha256:${sha256(yaml)}`,
    };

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
