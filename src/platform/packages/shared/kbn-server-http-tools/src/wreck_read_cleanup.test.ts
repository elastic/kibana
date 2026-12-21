/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Readable } from 'stream';
import { randomBytes } from 'crypto';
import { createGunzip, gzipSync } from 'zlib';
import Wreck from '@hapi/wreck';
import { ensureWreckReadCleanup } from './wreck_read_cleanup';

const createReadableSource = (): Readable =>
  new Readable({
    read() {},
  });

describe('ensureWreckReadCleanup', () => {
  beforeAll(() => {
    ensureWreckReadCleanup();
  });

  test('is idempotent when called multiple times', () => {
    const wreckProto = Object.getPrototypeOf(Wreck) as { _read: unknown };
    const wrappedRead = wreckProto._read;

    ensureWreckReadCleanup();
    ensureWreckReadCleanup();

    expect(wreckProto._read).toBe(wrappedRead);
  });

  test('reads normal payloads without changing behavior', async () => {
    const source = createReadableSource();
    source.push(Buffer.from('{"ok":true}'));
    source.push(null);

    const payload = await Wreck.read(source, { maxBytes: 64, timeout: 1000, json: 'force' });

    expect(payload).toEqual({ ok: true });
  });

  test('unpipes Recorder on timeout while leaving a Readable source intact to drain', async () => {
    const source = createReadableSource();
    source.push(Buffer.from('{"a":"'));

    await expect(Wreck.read(source, { maxBytes: 32, timeout: 40 })).rejects.toMatchObject({
      output: { statusCode: 408 },
    });

    expect(source.destroyed).toBe(false);
    expect(source.listenerCount('data')).toBe(0);

    source.resume();
    source.push(Buffer.from(`${'x'.repeat(128)}"}`));
    source.push(null);

    await new Promise<void>((resolve) => source.once('end', resolve));
  });

  test('destroys intermediate Transform decoders on timeout so drained bytes do not buffer', async () => {
    const source = createReadableSource();
    const decoder = createGunzip();
    source.pipe(decoder);

    const compressed = gzipSync(randomBytes(256 * 1024));
    source.push(compressed.subarray(0, 10));

    await expect(Wreck.read(decoder, { maxBytes: 32, timeout: 40 })).rejects.toMatchObject({
      output: { statusCode: 408 },
    });

    expect(decoder.destroyed).toBe(true);
    expect(decoder.listenerCount('data')).toBe(0);
    expect(source.destroyed).toBe(false);

    source.resume();
    source.push(compressed.subarray(10));
    source.push(null);

    await new Promise<void>((resolve) => source.once('end', resolve));
    expect(decoder.writableLength).toBe(0);
    expect(source.listenerCount('data')).toBe(0);
  });

  test('preserves maxBytes error when exceeded before timeout', async () => {
    const source = createReadableSource();
    const readPromise = Wreck.read(source, { maxBytes: 16, timeout: 1000 });
    source.push(Buffer.from('x'.repeat(64)));
    source.push(null);

    await expect(readPromise).rejects.toMatchObject({
      output: { statusCode: 413 },
    });
  });

  test('applies to Wreck.defaults() client instances via prototype', async () => {
    const customClient = Wreck.defaults({ timeout: 40, maxBytes: 32 });
    const source = createReadableSource();
    source.push(Buffer.from('{"a":"'));

    await expect(customClient.read(source)).rejects.toMatchObject({
      output: { statusCode: 408 },
    });

    expect(source.destroyed).toBe(false);
    expect(source.listenerCount('data')).toBe(0);

    source.resume();
    source.push(Buffer.from(`${'x'.repeat(128)}"}`));
    source.push(null);

    await new Promise<void>((resolve) => source.once('end', resolve));
  });
});
