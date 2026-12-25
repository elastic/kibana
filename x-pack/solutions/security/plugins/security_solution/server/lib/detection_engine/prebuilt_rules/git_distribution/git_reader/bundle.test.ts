/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { deflateSync } from 'zlib';
import { buildBundle, buildPack, makeObject, packObjectHeader } from '../test_helpers/git_fixtures';
import { readBundle, readPackStream } from './bundle';
import { STRICT_STATIC_POLICY, createRepoPolicy } from './policy';

async function* chunked(buffer: Buffer, size: number): AsyncIterable<Uint8Array> {
  for (let offset = 0; offset < buffer.length; offset += size) {
    yield buffer.subarray(offset, offset + size);
  }
}

async function collect(buffer: Buffer, chunkSize = 7, policy = STRICT_STATIC_POLICY) {
  const bundle = await readBundle(chunked(buffer, chunkSize), policy);
  const objects = [];

  for await (const object of bundle.objects()) {
    objects.push(object);
  }

  return { header: bundle.header, objects };
}

describe('readBundle', () => {
  const blob = makeObject('blob', 'hello');
  const big = makeObject('blob', Buffer.alloc(100_000, 'abc'));
  const empty = makeObject('blob', '');
  const refs = [{ id: blob.id, name: 'refs/heads/main' }];

  it('reads the header and every object of a pack, whatever the chunking', async () => {
    const bundle = buildBundle({
      prerequisites: ['a'.repeat(64)],
      refs,
      pack: buildPack([blob, big, empty]),
    });

    for (const chunkSize of [1, 7, 4096, bundle.length]) {
      const { header, objects } = await collect(bundle, chunkSize);

      expect(header).toEqual({
        version: 3,
        objectFormat: 'sha256',
        prerequisites: ['a'.repeat(64)],
        refs,
      });
      expect(objects.map(({ id, type }) => ({ id, type }))).toEqual(
        [blob, big, empty].map(({ id, type }) => ({ id, type }))
      );
      expect(objects[1].body.equals(big.body)).toBe(true);
    }
  });

  it('rejects a corrupted pack checksum', async () => {
    const pack = buildPack([blob]);

    pack[pack.length - 1] = (pack[pack.length - 1] + 1) % 256;

    await expect(collect(buildBundle({ refs, pack }))).rejects.toThrow('Pack checksum');
  });

  it('rejects trailing data after the pack', async () => {
    const pack = Buffer.concat([buildPack([blob]), Buffer.from('x')]);

    await expect(collect(buildBundle({ refs, pack }))).rejects.toThrow('Unexpected data');
  });

  it('rejects delta objects under the strict policy', async () => {
    const body = deflateSync(Buffer.from('x'));
    const header = Buffer.alloc(12);

    header.write('PACK');
    header.writeUInt32BE(2, 4);
    header.writeUInt32BE(1, 8);

    const pack = Buffer.concat([header, packObjectHeader(7, 1), body]);

    await expect(collect(buildBundle({ refs, pack }))).rejects.toThrow('Delta objects');
  });

  it('rejects objects over the size limit before inflating them', async () => {
    const policy = { ...STRICT_STATIC_POLICY, maxObjectSize: 10 };

    await expect(collect(buildBundle({ refs, pack: buildPack([big]) }), 7, policy)).rejects.toThrow(
      'exceeds the limit'
    );
  });

  it('rejects a bundle with another object format', async () => {
    const bundle = buildBundle({ refs, pack: buildPack([blob]) });

    await expect(collect(bundle, 7, { ...STRICT_STATIC_POLICY, hash: 'sha1' })).rejects.toThrow(
      'does not match policy'
    );
  });

  it('rejects a truncated pack', async () => {
    const pack = buildPack([blob, big]);

    await expect(collect(buildBundle({ refs, pack: pack.subarray(0, 40) }))).rejects.toThrow();
  });

  describe('ref deltas', () => {
    const repoPolicy = createRepoPolicy('sha256');
    const base = makeObject('blob', 'hello world, hello world');

    function refDelta(deltaBody: Buffer): Buffer {
      const header = Buffer.alloc(12);

      header.write('PACK');
      header.writeUInt32BE(2, 4);
      header.writeUInt32BE(2, 8);

      const body = Buffer.concat([
        header,
        packObjectHeader(3, base.body.length),
        deflateSync(base.body),
        packObjectHeader(7, deltaBody.length),
        Buffer.from(base.id, 'hex'),
        deflateSync(deltaBody),
      ]);

      return Buffer.concat([body, createHash('sha256').update(body).digest()]);
    }

    async function readPack(pack: Buffer) {
      const objects = [];

      for await (const object of readPackStream(chunked(pack, 5), repoPolicy)) {
        objects.push(object);
      }

      return objects;
    }

    it('applies copy and insert instructions against an earlier object', async () => {
      // source size 24, target size 17: copy 11 bytes from 0, insert "!!", copy 4 bytes from 12
      const delta = Buffer.concat([
        Buffer.from([24, 17]),
        Buffer.from([0x90, 11]),
        Buffer.from([2]),
        Buffer.from('!!'),
        Buffer.from([0x91, 12, 4]),
      ]);
      const objects = await readPack(refDelta(delta));

      expect(objects[1].type).toBe('blob');
      expect(objects[1].body.toString()).toBe('hello world!! hel');
      expect(objects[1].id).toBe(makeObject('blob', 'hello world!! hel').id);
    });

    it('rejects a delta that copies out of bounds', async () => {
      const delta = Buffer.concat([Buffer.from([24, 10]), Buffer.from([0x91, 20, 10])]);

      await expect(readPack(refDelta(delta))).rejects.toThrow('out of bounds');
    });

    it('rejects a delta whose base is not in the pack', async () => {
      const header = Buffer.alloc(12);

      header.write('PACK');
      header.writeUInt32BE(2, 4);
      header.writeUInt32BE(1, 8);

      const delta = Buffer.from([24, 0]);
      const body = Buffer.concat([
        header,
        packObjectHeader(7, delta.length),
        Buffer.from(base.id, 'hex'),
        deflateSync(delta),
      ]);
      const pack = Buffer.concat([body, createHash('sha256').update(body).digest()]);

      await expect(readPack(pack)).rejects.toThrow('not an earlier object');
    });
  });
});
