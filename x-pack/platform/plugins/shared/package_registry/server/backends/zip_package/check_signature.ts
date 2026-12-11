/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { verifyDetachedSignature } from '../../signature';
import type { PackageVerification, PackageVerificationPolicy } from '../../types';

/**
 * Checks a package zip against its detached signature, by the policy. Without a signature or a
 * key, `optional` gives `unknown` and `required` refuses. A signature that fails is refused in both.
 */
export const checkZipSignature = async ({
  label,
  zip,
  readSignature,
  missingSignatureReason,
  policy,
  readPublicKey,
}: {
  label: string;
  zip: Buffer;
  /** Undefined when the package has no signature. */
  readSignature: (() => Promise<string>) | undefined;
  missingSignatureReason: string;
  policy: PackageVerificationPolicy;
  readPublicKey: () => Promise<string>;
}): Promise<PackageVerification> => {
  if (!readSignature) {
    if (policy === 'required') {
      throw new Error(`${label} has no signature file`);
    }
    return { status: 'unknown', reason: missingSignatureReason };
  }
  let armoredPublicKey: string;
  try {
    armoredPublicKey = await readPublicKey();
  } catch (error) {
    if (policy === 'required') {
      throw error;
    }
    return { status: 'unknown', reason: error.message };
  }
  const signature = await verifyDetachedSignature({
    content: zip,
    armoredSignature: await readSignature(),
    armoredPublicKey,
  });
  // Refused in both policies, as Fleet refuses an "unverified" package.
  if (!signature.verified) {
    throw new Error(`The signature of ${label} does not verify: ${signature.error}`);
  }
  return { status: 'verified', keyId: signature.keyId };
};
