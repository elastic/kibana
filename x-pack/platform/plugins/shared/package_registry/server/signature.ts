/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SignatureCheck } from './types';

// Loaded lazily, same as Fleet does: only a node that reads a package pays for it.
const loadOpenpgp = () => import('openpgp');

/** Checks a detached armored OpenPGP signature of `content` against a public key. */
export const verifyDetachedSignature = async ({
  content,
  armoredSignature,
  armoredPublicKey,
}: {
  content: Buffer;
  armoredSignature: string;
  armoredPublicKey: string;
}): Promise<SignatureCheck> => {
  const openpgp = await loadOpenpgp();
  const verificationKeys = await openpgp.readKey({ armoredKey: armoredPublicKey });
  const signature = await openpgp.readSignature({ armoredSignature });
  // A plain Uint8Array: openpgp checks `instanceof Uint8Array`, which a Buffer from another realm
  // fails (as in Kibana's jsdom integration tests).
  const message = await openpgp.createMessage({ binary: Uint8Array.from(content) });
  const {
    signatures: [first],
  } = await openpgp.verify({
    message,
    signature,
    verificationKeys,
    // As in Fleet: the Elastic key was reformatted from SHA1 to SHA256 in September 2023, so its
    // self-signatures are newer than the signatures of packages published before that.
    config: { allowInsecureVerificationWithReformattedKeys: true },
  });
  if (!first) {
    return { verified: false, error: 'the signature file holds no signature' };
  }
  try {
    await first.verified;
    return { verified: true, keyId: first.keyID.toHex() };
  } catch (error) {
    return { verified: false, error: error instanceof Error ? error.message : String(error) };
  }
};
