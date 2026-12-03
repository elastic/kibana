/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ToolingLog, ToolingLogCollectingWriter } from '@kbn/tooling-log';
import {
  CLOUD_SESSION_CACHE_TTL_ENV_VAR,
  deleteCachedCloudSession,
  getCloudSessionCacheTtlMs,
  readCachedCloudSession,
  writeCachedCloudSession,
} from './cloud_session_cache';

const MINUTE_MS = 60_000;
const DEFAULT_TTL_MS = 30 * MINUTE_MS;

describe('cloud_session_cache', () => {
  const log = new ToolingLog();
  const logWriter = new ToolingLogCollectingWriter('debug');
  const hostname = 'console.qa.cld.elstc.co';
  const email = 'viewer@elastic.co';

  let cacheDir: string;
  let params: { cacheDir: string; hostname: string; email: string; log: ToolingLog };

  beforeAll(() => {
    log.setWriters([logWriter]);
  });

  beforeEach(() => {
    delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
    logWriter.messages.length = 0;
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-session-cache-'));
    params = { cacheDir, hostname, email, log };
  });

  afterEach(() => {
    delete process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  const readEntry = () => {
    const [fileName] = fs.readdirSync(cacheDir);
    return JSON.parse(fs.readFileSync(path.resolve(cacheDir, fileName), 'utf8'));
  };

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

    test('falls back to the default lifetime for an empty value', () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '  ';
      expect(getCloudSessionCacheTtlMs(log)).toBe(DEFAULT_TTL_MS);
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

  describe('writeCachedCloudSession', () => {
    test('persists the token and returns it on read', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      expect(readCachedCloudSession(params)).toBe('mocked_token');
      expect(readEntry()).toEqual({
        hostname,
        email,
        token: 'mocked_token',
        createdAt: expect.any(Number),
        expiresAt: expect.any(Number),
      });
    });

    test('creates the cache directory when it does not exist', () => {
      const nestedCacheDir = path.resolve(cacheDir, 'nested');
      writeCachedCloudSession({ ...params, cacheDir: nestedCacheDir, token: 'mocked_token' });

      expect(readCachedCloudSession({ ...params, cacheDir: nestedCacheDir })).toBe('mocked_token');
    });

    // file permissions are not enforced the same way on Windows
    const testOnPosix = process.platform === 'win32' ? test.skip : test;

    testOnPosix('keeps the entry readable by the current user only', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      const [fileName] = fs.readdirSync(cacheDir);
      const { mode } = fs.statSync(path.resolve(cacheDir, fileName));
      expect((mode % 0o1000).toString(8)).toBe('600');
    });

    test('does not write anything when caching is disabled', () => {
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0';
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      expect(fs.readdirSync(cacheDir)).toEqual([]);
    });

    test('does not throw when the entry cannot be written', () => {
      const unwritableCacheDir = path.resolve(cacheDir, 'file.txt');
      fs.writeFileSync(unwritableCacheDir, 'not a directory');

      expect(() =>
        writeCachedCloudSession({ ...params, cacheDir: unwritableCacheDir, token: 'mocked_token' })
      ).not.toThrow();
      expect(logWriter.messages.join('\n')).toContain(
        `Failed to cache the cloud session for '${email}'`
      );
    });
  });

  describe('readCachedCloudSession', () => {
    test('returns undefined when nothing was cached', () => {
      expect(readCachedCloudSession(params)).toBeUndefined();
    });

    test('returns undefined when caching is disabled', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });
      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '0';

      expect(readCachedCloudSession(params)).toBeUndefined();
    });

    test('does not share the entry between users or Cloud hosts', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      expect(readCachedCloudSession({ ...params, email: 'editor@elastic.co' })).toBeUndefined();
      expect(readCachedCloudSession({ ...params, hostname: 'console.other.co' })).toBeUndefined();
      expect(readCachedCloudSession(params)).toBe('mocked_token');
    });

    test('drops the entry when the persisted lifetime is over', () => {
      const nowSpy = jest.spyOn(Date, 'now');
      nowSpy.mockReturnValue(1_000);
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      nowSpy.mockReturnValue(1_000 + DEFAULT_TTL_MS);
      expect(readCachedCloudSession(params)).toBeUndefined();
      expect(fs.readdirSync(cacheDir)).toEqual([]);

      nowSpy.mockRestore();
    });

    test('honours a lifetime lowered after the entry was written', () => {
      const nowSpy = jest.spyOn(Date, 'now');
      nowSpy.mockReturnValue(1_000);
      writeCachedCloudSession({ ...params, token: 'mocked_token' });

      nowSpy.mockReturnValue(1_000 + 10 * MINUTE_MS);
      expect(readCachedCloudSession(params)).toBe('mocked_token');

      process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR] = '5';
      expect(readCachedCloudSession(params)).toBeUndefined();

      nowSpy.mockRestore();
    });

    test('ignores a corrupted entry and an entry without a token', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });
      const [fileName] = fs.readdirSync(cacheDir);
      const filePath = path.resolve(cacheDir, fileName);

      fs.writeFileSync(filePath, '{"token":');
      expect(readCachedCloudSession(params)).toBeUndefined();

      fs.writeFileSync(
        filePath,
        JSON.stringify({ hostname, email, createdAt: Date.now(), expiresAt: Date.now() + 1000 })
      );
      expect(readCachedCloudSession(params)).toBeUndefined();
      expect(logWriter.messages.join('\n')).toContain('malformed cloud session cache entry');
    });
  });

  describe('deleteCachedCloudSession', () => {
    test('removes the cached entry', () => {
      writeCachedCloudSession({ ...params, token: 'mocked_token' });
      deleteCachedCloudSession(params);

      expect(readCachedCloudSession(params)).toBeUndefined();
      expect(fs.readdirSync(cacheDir)).toEqual([]);
    });
  });
});
