/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPublicKey, verify } from 'crypto';
import { GitReaderError } from './errors';
import { computeDigest } from './object_id';

const MAGIC = Buffer.from('SSHSIG');
const ARMOR_BEGIN = '-----BEGIN SSH SIGNATURE-----';
const ARMOR_END = '-----END SSH SIGNATURE-----';
const KEY_TYPE = 'ecdsa-sha2-nistp256';
const CURVE = 'nistp256';
const COORDINATE_LENGTH = 32;

/**
 * Verifies an OpenSSH `sshsig` signature (as produced by `git tag -s` with `gpg.format=ssh`)
 * using `node:crypto` only. Supports `ecdsa-sha2-nistp256` keys, the key type Elastic signs with.
 *
 * @param armoredSignature The `-----BEGIN SSH SIGNATURE-----` block.
 * @param payload The signed bytes.
 * @param trustedPublicKeys Public keys in `authorized_keys` format: `<type> <base64> [comment]`.
 * @param namespace Expected signature namespace, `git` for git objects.
 */
export function verifySshSignature(
  armoredSignature: string,
  payload: Uint8Array,
  trustedPublicKeys: readonly string[],
  namespace = 'git'
): void {
  const blob = decodeArmor(armoredSignature);
  const reader = new SshReader(blob);

  if (!reader.take(MAGIC.length).equals(MAGIC)) {
    throw invalid('Bad signature magic');
  }

  if (reader.uint32() !== 1) {
    throw new GitReaderError('unsupported_signature', 'Unsupported sshsig version');
  }

  const publicKeyBlob = reader.string();
  const signatureNamespace = reader.string().toString('utf8');
  reader.string(); // reserved
  const hashAlgorithm = reader.string().toString('utf8');
  const signatureBlob = reader.string();

  if (signatureNamespace !== namespace) {
    throw invalid(`Unexpected signature namespace "${signatureNamespace}"`);
  }

  if (hashAlgorithm !== 'sha256' && hashAlgorithm !== 'sha512') {
    throw new GitReaderError('unsupported_signature', `Unsupported hash ${hashAlgorithm}`);
  }

  if (!trustedPublicKeys.some((key) => decodeAuthorizedKey(key).equals(publicKeyBlob))) {
    throw invalid('Signed by a key that is not trusted');
  }

  const key = new SshReader(publicKeyBlob);

  if (key.string().toString() !== KEY_TYPE || key.string().toString() !== CURVE) {
    throw new GitReaderError('unsupported_signature', `Only ${KEY_TYPE} keys are supported`);
  }

  const point = key.string();

  if (point.length !== 1 + 2 * COORDINATE_LENGTH || point[0] !== 0x04) {
    throw invalid('Malformed public key point');
  }

  const signature = new SshReader(signatureBlob);

  if (signature.string().toString() !== KEY_TYPE) {
    throw invalid('Signature key type mismatch');
  }

  const rs = new SshReader(signature.string());
  const r = toFixedWidth(rs.string());
  const s = toFixedWidth(rs.string());

  const signedData = Buffer.concat([
    MAGIC,
    sshString(Buffer.from(signatureNamespace)),
    sshString(Buffer.alloc(0)),
    sshString(Buffer.from(hashAlgorithm)),
    sshString(computeDigest(hashAlgorithm, payload)),
  ]);

  const publicKey = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 1 + COORDINATE_LENGTH).toString('base64url'),
      y: point.subarray(1 + COORDINATE_LENGTH).toString('base64url'),
    },
    format: 'jwk',
  });

  const valid = verify(
    'sha256',
    signedData,
    { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.concat([r, s])
  );

  if (!valid) {
    throw invalid('Signature does not match the payload');
  }
}

function decodeArmor(armored: string): Buffer {
  const lines = armored
    .trim()
    .split('\n')
    .map((line) => line.trim());

  if (lines[0] !== ARMOR_BEGIN || lines[lines.length - 1] !== ARMOR_END) {
    throw invalid('Malformed signature armor');
  }

  return Buffer.from(lines.slice(1, -1).join(''), 'base64');
}

function decodeAuthorizedKey(line: string): Buffer {
  const [type, encoded] = line.trim().split(/\s+/);

  if (type !== KEY_TYPE || !encoded) {
    throw new GitReaderError('unsupported_signature', `Trusted key must be ${KEY_TYPE}`);
  }

  return Buffer.from(encoded, 'base64');
}

/** SSH mpint to a fixed width unsigned big-endian integer, as `ieee-p1363` expects. */
function toFixedWidth(mpint: Buffer): Buffer {
  let value = mpint;

  while (value.length > COORDINATE_LENGTH && value[0] === 0) {
    value = value.subarray(1);
  }

  if (value.length > COORDINATE_LENGTH) {
    throw invalid('Signature component is too large');
  }

  return Buffer.concat([Buffer.alloc(COORDINATE_LENGTH - value.length), value]);
}

function sshString(bytes: Buffer): Buffer {
  const length = Buffer.alloc(4);

  length.writeUInt32BE(bytes.length);

  return Buffer.concat([length, bytes]);
}

function invalid(message: string): GitReaderError {
  return new GitReaderError('signature_invalid', message);
}

class SshReader {
  private offset = 0;

  constructor(private readonly buffer: Buffer) {}

  take(length: number): Buffer {
    if (this.offset + length > this.buffer.length) {
      throw invalid('Truncated signature data');
    }

    const bytes = this.buffer.subarray(this.offset, this.offset + length);

    this.offset += length;

    return bytes;
  }

  uint32(): number {
    return this.take(4).readUInt32BE();
  }

  string(): Buffer {
    return this.take(this.uint32());
  }
}
