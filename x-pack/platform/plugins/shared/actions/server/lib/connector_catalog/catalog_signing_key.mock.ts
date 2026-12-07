/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface CatalogSigningKeyMock {
  /** Armored, as `xpack.actions.catalog.devPublicKeys` takes it. */
  armoredPublicKey: string;
  /** Returns an armored detached signature of the manifest, as in `manifest.json.sig`. */
  sign: (raw: string) => Promise<string>;
}

/** Generates an OpenPGP key that signs catalog manifests in tests. */
export const createCatalogSigningKey = async (): Promise<CatalogSigningKeyMock> => {
  const openpgp = await import('openpgp');
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: 'curve25519',
    userIDs: [{ name: 'catalog test key' }],
    format: 'object',
  });
  return {
    armoredPublicKey: publicKey.armor(),
    sign: async (raw) =>
      openpgp.sign({
        message: await openpgp.createMessage({ binary: Uint8Array.from(Buffer.from(raw, 'utf8')) }),
        signingKeys: privateKey,
        detached: true,
      }),
  };
};
