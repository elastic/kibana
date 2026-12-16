/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash, generateKeyPairSync, sign } from 'crypto';
import { deflateSync } from 'zlib';
import type { GitObjectType } from '../git_reader';
import { computeObjectId } from '../git_reader';

export interface TestObject {
  type: GitObjectType;
  body: Buffer;
  id: string;
}

export function makeObject(type: GitObjectType, body: Buffer | string): TestObject {
  const buffer = Buffer.from(body);

  return { type, body: buffer, id: computeObjectId('sha256', type, buffer) };
}

const TYPE_CODES: Record<GitObjectType, number> = { commit: 1, tree: 2, blob: 3, tag: 4 };

export function buildPack(objects: TestObject[]): Buffer {
  const header = Buffer.alloc(12);

  header.write('PACK');
  header.writeUInt32BE(2, 4);
  header.writeUInt32BE(objects.length, 8);

  const parts: Buffer[] = [header];

  for (const object of objects) {
    parts.push(packObjectHeader(TYPE_CODES[object.type], object.body.length));
    parts.push(deflateSync(object.body));
  }

  const body = Buffer.concat(parts);

  return Buffer.concat([body, createHash('sha256').update(body).digest()]);
}

export function packObjectHeader(typeCode: number, size: number): Buffer {
  let remaining = Math.floor(size / 16);
  const bytes: number[] = [typeCode * 16 + (size % 16) + (remaining > 0 ? 0x80 : 0)];

  while (remaining > 0) {
    const next = remaining % 128;

    remaining = Math.floor(remaining / 128);
    bytes.push(next + (remaining > 0 ? 0x80 : 0));
  }

  return Buffer.from(bytes);
}

export function buildBundle(options: {
  prerequisites?: string[];
  refs: Array<{ id: string; name: string }>;
  pack: Buffer;
}): Buffer {
  const lines = [
    '# v3 git bundle',
    '@object-format=sha256',
    ...(options.prerequisites ?? []).map((id) => `-${id} prerequisite`),
    ...options.refs.map((ref) => `${ref.id} ${ref.name}`),
    '',
    '',
  ];

  return Buffer.concat([Buffer.from(lines.join('\n')), options.pack]);
}

export interface TestSigner {
  /** `authorized_keys` formatted public key. */
  publicKey: string;
  sign(payload: Buffer): string;
}

/** Produces `sshsig` signatures like `ssh-keygen -Y sign -n git`, with ecdsa-sha2-nistp256. */
export function createTestSigner(): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const point = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x as string, 'base64url'),
    Buffer.from(jwk.y as string, 'base64url'),
  ]);
  const keyBlob = Buffer.concat([
    sshString('ecdsa-sha2-nistp256'),
    sshString('nistp256'),
    sshString(point),
  ]);

  return {
    publicKey: `ecdsa-sha2-nistp256 ${keyBlob.toString('base64')} test`,
    sign: (payload) => {
      const signedData = Buffer.concat([
        Buffer.from('SSHSIG'),
        sshString('git'),
        sshString(''),
        sshString('sha512'),
        sshString(createHash('sha512').update(payload).digest()),
      ]);
      const rs = sign('sha256', signedData, { key: privateKey, dsaEncoding: 'ieee-p1363' });
      const signature = Buffer.concat([
        sshString('ecdsa-sha2-nistp256'),
        sshString(
          Buffer.concat([sshString(mpint(rs.subarray(0, 32))), sshString(mpint(rs.subarray(32)))])
        ),
      ]);
      const blob = Buffer.concat([
        Buffer.from('SSHSIG'),
        Buffer.from([0, 0, 0, 1]),
        sshString(keyBlob),
        sshString('git'),
        sshString(''),
        sshString('sha512'),
        sshString(signature),
      ]);
      const base64 =
        blob
          .toString('base64')
          .match(/.{1,70}/g)
          ?.join('\n') ?? '';

      return `-----BEGIN SSH SIGNATURE-----\n${base64}\n-----END SSH SIGNATURE-----\n`;
    },
  };
}

function sshString(value: Buffer | string): Buffer {
  const bytes = Buffer.from(value);
  const length = Buffer.alloc(4);

  length.writeUInt32BE(bytes.length);

  return Buffer.concat([length, bytes]);
}

function mpint(unsigned: Buffer): Buffer {
  let value = unsigned;

  while (value.length > 1 && value[0] === 0) {
    value = value.subarray(1);
  }

  return value[0] >= 0x80 ? Buffer.concat([Buffer.from([0]), value]) : value;
}
