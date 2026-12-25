/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { verifySshSignature } from './ssh_signature';

// Produced with: ssh-keygen -t ecdsa -b 256 && ssh-keygen -Y sign -f key -n git payload
const PUBLIC_KEY =
  'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBL7oXTObsGctFdc/XGjT8sHE+XXMxGkZNsYC7dvF8Gz4GIGGB8CSVlMjSaP0OyDjh4Uli4gIv10W9yX6ApGjnFo= test';
const PAYLOAD = Buffer.from('object abc\ntype commit\ntag main/1\n\n{"channel":"main"}\n');
const SIGNATURE = `-----BEGIN SSH SIGNATURE-----
U1NIU0lHAAAAAQAAAGgAAAATZWNkc2Etc2hhMi1uaXN0cDI1NgAAAAhuaXN0cDI1NgAAAE
EEvuhdM5uwZy0V1z9caNPywcT5dczEaRk2xgLt28XwbPgYgYYHwJJWUyNJo/Q7IOOHhSWL
iAi/XRb3JfoCkaOcWgAAAANnaXQAAAAAAAAABnNoYTUxMgAAAGUAAAATZWNkc2Etc2hhMi
1uaXN0cDI1NgAAAEoAAAAhANDrw+yyjc7EvofqXMhgq2/q50miH7lEAFeti4eNYfHoAAAA
IQCR5CobDGBNM1u5U27z/6oNnZf5pWUKQzlC6UJdt8u47A==
-----END SSH SIGNATURE-----
`;
const OTHER_KEY =
  'ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBHmEz2o5vRvOjQvPj1OvYk1GYQ5D3iJ8yzY2TfG4cZ7pQ8o0Q2m0M4y9p6bX2Xn0dQ3k7mC3wq5bFv8R1sT0uVw= other';

describe('verifySshSignature', () => {
  it('accepts a signature made by ssh-keygen with a trusted key', () => {
    expect(() => verifySshSignature(SIGNATURE, PAYLOAD, [PUBLIC_KEY])).not.toThrow();
  });

  it('rejects a tampered payload', () => {
    const tampered = Buffer.from(PAYLOAD);

    tampered[0] = (tampered[0] + 1) % 256;

    expect(() => verifySshSignature(SIGNATURE, tampered, [PUBLIC_KEY])).toThrow(
      'Signature does not match the payload'
    );
  });

  it('rejects a key that is not trusted', () => {
    expect(() => verifySshSignature(SIGNATURE, PAYLOAD, [OTHER_KEY])).toThrow(
      'Signed by a key that is not trusted'
    );
  });

  it('rejects another namespace', () => {
    expect(() => verifySshSignature(SIGNATURE, PAYLOAD, [PUBLIC_KEY], 'file')).toThrow(
      'Unexpected signature namespace'
    );
  });

  it('rejects malformed armor', () => {
    expect(() => verifySshSignature('garbage', PAYLOAD, [PUBLIC_KEY])).toThrow(
      'Malformed signature armor'
    );
  });
});
