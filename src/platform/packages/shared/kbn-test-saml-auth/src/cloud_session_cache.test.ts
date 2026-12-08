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
import * as path from 'path';
import { setTimeout as delay } from 'timers/promises';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog, ToolingLogCollectingWriter } from '@kbn/tooling-log';
import {
  CLOUD_SESSION_CACHE_TTL_ENV_VAR,
  createCloudSessionCache,
  getCloudSessionCacheTtlMs,
} from './cloud_session_cache';

const MINUTE_MS = 60_000;
const DEFAULT_TTL_MS = 30 * MINUTE_MS;

describe('cloud_session_cache', () => {
  const log = new ToolingLog();
  const logWriter = new ToolingLogCollectingWriter('debug');
  const key = { hostname: 'console.qa.cld.elstc.co', email: 'viewer@elastic.co' };

  let dir: string;
  let cacheDir: string;

  beforeAll(() => {
    log.setWriters([logWriter]);
  });

  beforeEach(() => {
    delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
    logWriter.messages.length = 0;
    dir = `cloud_sessions_test_${crypto.randomBytes(8).toString('hex')}`;
    cacheDir = path.resolve(REPO_ROOT, 'data', dir);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  describe('getCloudSessionCacheTtlMs', () => {
    test('defaults to 30 minutes', () => {
      expect(getCloudSessionCacheTtlMs(log)).toBe(DEFAULT_TTL_MS);
    });

    test('reads the lifetime in minutes from the environment', () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '5';
      expect(getCloudSessionCacheTtlMs(log)).toBe(5 * MINUTE_MS);
    });

    test(`returns 0 when caching is disabled with '0'`, () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0';
      expect(getCloudSessionCacheTtlMs(log)).toBe(0);
    });

    test('warns and falls back to the default lifetime for an invalid value', async () => {
      // the warning is only logged once per process, so the module is re-imported to assert it
      jest.resetModules();
      const { getCloudSessionCacheTtlMs: getTtlMs } = await import('./cloud_session_cache');

      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = 'ten';
      expect(getTtlMs(log)).toBe(DEFAULT_TTL_MS);

      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '-5';
      expect(getTtlMs(log)).toBe(DEFAULT_TTL_MS);

      expect(logWriter.messages.filter((msg) => msg.includes('must be a positive number'))).toEqual(
        [expect.stringContaining(`got 'ten'`)]
      );
    });
  });

  describe('createCloudSessionCache', () => {
    // the disk store is not created in FIPS mode, see the test below
    const testWithDiskStore = crypto.getFips() === 1 ? test.skip : test;

    testWithDiskStore('stores the session and reads it back', async () => {
      const cache = createCloudSessionCache({ log, dir });

      await cache?.set(key, 'mocked_token');

      expect(await cache?.get(key)).toBe('mocked_token');
      expect(await createCloudSessionCache({ log, dir })?.get(key)).toBe('mocked_token');
    });

    testWithDiskStore('does not share the session between users or Cloud hosts', async () => {
      const cache = createCloudSessionCache({ log, dir });
      await cache?.set(key, 'mocked_token');

      expect(await cache?.get({ ...key, email: 'editor@elastic.co' })).toBeUndefined();
      expect(await cache?.get({ ...key, hostname: 'console.other.co' })).toBeUndefined();
    });

    testWithDiskStore('drops the session once the lifetime is over', async () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0.005'; // 300ms
      const cache = createCloudSessionCache({ log, dir });

      await cache?.set(key, 'mocked_token');
      expect(await cache?.get(key)).toBe('mocked_token');

      await delay(400);
      expect(await cache?.get(key)).toBeUndefined();
    });

    testWithDiskStore('removes the session on delete', async () => {
      const cache = createCloudSessionCache({ log, dir });
      await cache?.set(key, 'mocked_token');

      await cache?.delete(key);

      expect(await cache?.get(key)).toBeUndefined();
    });

    test('returns nothing when caching is disabled', () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0';

      expect(createCloudSessionCache({ log, dir })).toBeUndefined();
      expect(fs.existsSync(cacheDir)).toBe(false);
    });

    test('returns nothing when the cache directory is not writable', () => {
      fs.mkdirSync(path.dirname(cacheDir), { recursive: true });
      fs.writeFileSync(cacheDir, 'not a directory');

      expect(createCloudSessionCache({ log, dir })).toBeUndefined();
      expect(logWriter.messages.join('\n')).toContain('Cloud sessions are not cached');
    });

    // the disk store names its entries with an MD5 hash, which Node.js refuses to compute in FIPS mode
    test('returns nothing in FIPS mode', () => {
      jest.spyOn(crypto, 'getFips').mockReturnValue(1);

      expect(createCloudSessionCache({ log, dir })).toBeUndefined();
      expect(fs.existsSync(cacheDir)).toBe(false);
      expect(logWriter.messages.join('\n')).toContain('does not support FIPS mode');
    });

    // file permissions are not enforced the same way on Windows
    const testOnPosix = process.platform === 'win32' ? test.skip : testWithDiskStore;

    testOnPosix('keeps the cached sessions readable by the current user only', async () => {
      await createCloudSessionCache({ log, dir })?.set(key, 'mocked_token');

      expect((fs.statSync(cacheDir).mode % 0o1000).toString(8)).toBe('700');
    });
  });
});
