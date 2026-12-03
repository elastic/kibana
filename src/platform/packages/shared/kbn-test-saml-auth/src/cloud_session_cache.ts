/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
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

interface CloudSessionCacheEntry {
  hostname: string;
  email: string;
  token: string;
  createdAt: number;
  expiresAt: number;
}

export interface CloudSessionCacheParams {
  cacheDir: string;
  hostname: string;
  email: string;
  log: ToolingLog;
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

// Hashing the key keeps the user email out of the file name and the name filesystem-safe.
const getCacheFilePath = (cacheDir: string, hostname: string, email: string) =>
  path.resolve(
    cacheDir,
    `${createHash('sha256').update(`${hostname}|${email}`).digest('hex')}.json`
  );

const readCacheEntry = (
  filePath: string,
  hostname: string,
  email: string,
  log: ToolingLog
): CloudSessionCacheEntry | undefined => {
  let entry: Partial<CloudSessionCacheEntry>;
  try {
    entry = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CloudSessionCacheEntry>;
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log.debug(`Failed to read the cached cloud session from ${filePath}: ${err.message}`);
    }
    return undefined;
  }

  const isValid =
    typeof entry.token === 'string' &&
    entry.token.length > 0 &&
    typeof entry.createdAt === 'number' &&
    typeof entry.expiresAt === 'number' &&
    entry.hostname === hostname &&
    entry.email === email;

  if (!isValid) {
    log.debug(`Ignoring the malformed cloud session cache entry ${filePath}`);
    return undefined;
  }

  return entry as CloudSessionCacheEntry;
};

export const readCachedCloudSession = ({
  cacheDir,
  hostname,
  email,
  log,
}: CloudSessionCacheParams): string | undefined => {
  const ttlMs = getCloudSessionCacheTtlMs(log);
  if (ttlMs === 0) {
    return undefined;
  }

  const entry = readCacheEntry(getCacheFilePath(cacheDir, hostname, email), hostname, email, log);
  if (!entry) {
    return undefined;
  }

  // Applying the current lifetime as well as the persisted one, so that lowering it takes effect
  // on the entries written before the change.
  if (Math.min(entry.expiresAt, entry.createdAt + ttlMs) <= Date.now()) {
    log.debug(`Cached cloud session for '${email}' has expired`);
    deleteCachedCloudSession({ cacheDir, hostname, email, log });
    return undefined;
  }

  log.debug(`Reusing the cached cloud session for '${email}'`);
  return entry.token;
};

/**
 * Persists the Cloud session, failures are logged and ignored.
 */
export const writeCachedCloudSession = ({
  cacheDir,
  hostname,
  email,
  token,
  log,
}: CloudSessionCacheParams & { token: string }): void => {
  const ttlMs = getCloudSessionCacheTtlMs(log);
  if (ttlMs === 0) {
    return;
  }

  const createdAt = Date.now();
  const entry: CloudSessionCacheEntry = {
    hostname,
    email,
    token,
    createdAt,
    expiresAt: createdAt + ttlMs,
  };

  const filePath = getCacheFilePath(cacheDir, hostname, email);
  // Writing to a temporary file first, so that a process reading the cache concurrently never
  // picks up a partially written entry.
  const tempFilePath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;

  try {
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(tempFilePath, JSON.stringify(entry), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempFilePath, filePath);
    log.debug(
      `Cached the cloud session for '${email}' for the next ${ttlMs / MINUTE_MS} minute(s)`
    );
  } catch (err) {
    log.debug(`Failed to cache the cloud session for '${email}': ${err.message}`);
    try {
      fs.rmSync(tempFilePath, { force: true });
    } catch (cleanupErr) {
      log.debug(`Failed to remove ${tempFilePath}: ${cleanupErr.message}`);
    }
  }
};

export const deleteCachedCloudSession = ({
  cacheDir,
  hostname,
  email,
  log,
}: CloudSessionCacheParams): void => {
  try {
    fs.rmSync(getCacheFilePath(cacheDir, hostname, email), { force: true });
  } catch (err) {
    log.debug(`Failed to remove the cached cloud session for '${email}': ${err.message}`);
  }
};
