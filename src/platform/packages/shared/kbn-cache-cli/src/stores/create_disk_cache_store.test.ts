/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import crypto from 'crypto';
import * as fs from 'fs';
import Os from 'os';
import Path from 'path';
import { createDiskCacheStore } from './create_disk_cache_store';

describe('createDiskCacheStore', () => {
  let path: string;

  beforeEach(() => {
    path = fs.mkdtempSync(Path.join(Os.tmpdir(), 'kbn-cache-cli-test-'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(path, { recursive: true, force: true });
  });

  test('stores, reads and deletes entries without relying on MD5, unavailable in FIPS mode', async () => {
    const createHash = crypto.createHash;
    jest.spyOn(crypto, 'createHash').mockImplementation((algorithm, options) => {
      if (algorithm === 'md5') {
        throw new Error('error:0308010C:digital envelope routines::unsupported');
      }
      return createHash(algorithm, options);
    });
    const store = createDiskCacheStore({ path });
    store.on('error', (error) => {
      throw error;
    });

    await store.set('some/key with:unsafe|chars', 'value');
    expect(await store.get('some/key with:unsafe|chars')).toBe('value');
    expect(fs.readdirSync(path)).toEqual([expect.stringMatching(/^diskstore-[0-9a-f]{64}\.json$/)]);

    await store.delete('some/key with:unsafe|chars');
    expect(await store.get('some/key with:unsafe|chars')).toBeUndefined();
  });
});
