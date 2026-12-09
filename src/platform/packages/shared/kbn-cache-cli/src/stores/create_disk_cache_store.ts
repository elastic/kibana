/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import { DiskStore } from 'cache-manager-fs-hash';
import type { CacheManagerStore } from 'cache-manager';
import { KeyvAdapter } from 'cache-manager';
import { Keyv } from 'keyv';

export interface DiskCacheStoreOptions {
  path: string;
  ttl?: number;
}

const toFileName = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * Creates a Keyv store persisting entries on disk, with keys hashed using SHA-256 since the MD5
 * default of `cache-manager-fs-hash` is not available when Node.js runs in FIPS mode.
 */
export const createDiskCacheStore = ({ path, ttl }: DiskCacheStoreOptions): Keyv => {
  const diskStore = new DiskStore({ path, ttl, hash: false });

  const store: CacheManagerStore = {
    name: 'disk',
    get: (key) => diskStore.get(toFileName(key)),
    mget: (...keys) => diskStore.mget(...keys.map(toFileName)),
    set: (key, value, entryTtl) => diskStore.set(toFileName(key), value, entryTtl),
    mset: (data, entryTtl) =>
      diskStore.mset(
        ...Object.entries(data).flatMap(([key, value]) => [toFileName(key), value]),
        entryTtl
      ),
    del: (key) => diskStore.del(toFileName(key)),
    mdel: (...keys) => diskStore.mdel(...keys.map(toFileName)),
    ttl: (key) => diskStore.ttl(toFileName(key)),
    keys: () => diskStore.keys(),
    reset: () => diskStore.reset(),
  };

  return new Keyv({ store: new KeyvAdapter(store) });
};
