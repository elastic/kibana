/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash, getFips } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { createLocalDirDiskCacheStore } from '@kbn/cache-cli';
import { REPO_ROOT } from '@kbn/repo-info';
import { createCache } from 'cache-manager';
import type { ToolingLog } from '@kbn/tooling-log';

/**
 * Creating a Cloud session is a login call to the Cloud console, an endpoint shared by every test
 * job running against Cloud that starts responding with 429 when many of them log in at once. The
 * session depends on the console hostname and the user credentials only, so it is cached on disk
 * and reused by every test process started from the same checkout.
 */

/** Cache lifetime in minutes, '0' disables caching. */
export const CLOUD_SESSION_CACHE_TTL_ENV_VAR = 'TEST_CLOUD_SESSION_CACHE_TTL_MINS';

const DEFAULT_TTL_MINUTES = 30;
const MINUTE_MS = 60_000;
const DEFAULT_CACHE_DIR = 'cloud_sessions';

export interface CloudSessionKey {
  hostname: string;
  email: string;
}

export interface CloudSessionCache {
  get(key: CloudSessionKey): Promise<string | undefined>;
  set(key: CloudSessionKey, token: string): Promise<void>;
  delete(key: CloudSessionKey): Promise<void>;
}

let isInvalidTtlReported = false;

/**
 * Reads the cache lifetime from the environment, returns 0 when caching is disabled.
 */
export const getCloudSessionCacheTtlMs = (log: ToolingLog): number => {
  const value = process.env[CLOUD_SESSION_CACHE_TTL_ENV_VAR];
  if (value === undefined || value.trim().length === 0) {
    return DEFAULT_TTL_MINUTES * MINUTE_MS;
  }

  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes < 0) {
    if (!isInvalidTtlReported) {
      isInvalidTtlReported = true;
      log.warning(
        `'${CLOUD_SESSION_CACHE_TTL_ENV_VAR}' must be a positive number of minutes or 0 to disable the cache, got '${value}': using the default of ${DEFAULT_TTL_MINUTES} minutes`
      );
    }
    return DEFAULT_TTL_MINUTES * MINUTE_MS;
  }

  return minutes * MINUTE_MS;
};

/**
 * Returns the disk cache for Cloud sessions, or nothing when caching is disabled, Node.js runs in
 * FIPS mode or the cache directory is not writable. Cache failures are logged and never thrown: a
 * test run must work the same way with and without the cache.
 */
export const createCloudSessionCache = ({
  log,
  dir = DEFAULT_CACHE_DIR,
}: {
  log: ToolingLog;
  dir?: string;
}): CloudSessionCache | undefined => {
  const ttlMs = getCloudSessionCacheTtlMs(log);
  if (ttlMs === 0) {
    return undefined;
  }

  // The disk store names its entries with an MD5 hash, which Node.js refuses to compute in FIPS
  // mode: every write and read would fail and only show up as a cache miss.
  if (getFips() === 1) {
    log.debug('Cloud sessions are not cached, the disk store does not support FIPS mode');
    return undefined;
  }

  const cacheDir = path.resolve(REPO_ROOT, 'data', dir);
  try {
    // The store writes entries with the default umask, so the directory is what keeps the session
    // tokens out of reach of the other users of the machine.
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(cacheDir, 0o700);
  } catch (err) {
    log.warning(`Cloud sessions are not cached, ${cacheDir} is not writable: ${err.message}`);
    return undefined;
  }

  const cache = createCache({ stores: [createLocalDirDiskCacheStore({ dir, ttl: ttlMs })] });
  // Hashing the key keeps the user email out of the file name and the name filesystem-safe.
  const toCacheKey = ({ hostname, email }: CloudSessionKey) =>
    createHash('sha256').update(`${hostname}|${email}`).digest('hex');

  return {
    async get(key) {
      try {
        const token = await cache.get<string>(toCacheKey(key));
        if (token) {
          log.debug(`Reusing the cached cloud session for '${key.email}'`);
          return token;
        }
      } catch (err) {
        log.debug(`Failed to read the cached cloud session for '${key.email}': ${err.message}`);
      }
    },

    async set(key, token) {
      try {
        await cache.set(toCacheKey(key), token, ttlMs);
        log.debug(
          `Cached the cloud session for '${key.email}' for the next ${ttlMs / MINUTE_MS} minute(s)`
        );
      } catch (err) {
        log.debug(`Failed to cache the cloud session for '${key.email}': ${err.message}`);
      }
    },

    async delete(key) {
      try {
        await cache.del(toCacheKey(key));
      } catch (err) {
        log.debug(`Failed to remove the cached cloud session for '${key.email}': ${err.message}`);
      }
    },
  };
};
