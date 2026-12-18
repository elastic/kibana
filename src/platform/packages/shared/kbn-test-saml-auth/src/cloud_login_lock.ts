/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { setTimeout as delay } from 'timers/promises';
import type { ToolingLog } from '@kbn/tooling-log';

/**
 * Test workers are separate processes, so the lock they take before logging in to Cloud is a file:
 * the holder creates it with 'wx', which only succeeds for one of them, and the rest wait.
 */

/** How often the holder refreshes the lock, so waiters can tell it is still working. */
const HEARTBEAT_INTERVAL_MS = 15_000;
/** A lock not refreshed for this long belongs to a process that died without releasing it. */
const STALE_AFTER_MS = 60_000;
const POLL_INTERVAL_MS = 150;
/** Spread the waiters out, so they do not all wake up the moment the lock frees up. */
const POLL_JITTER_MS = 150;

const getLockPath = (dir: string, key: string): string =>
  path.join(dir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.login.lock`);

const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means it is running and belongs to somebody else.
    return err.code === 'EPERM';
  }
};

const readOwnerPid = (contents: string): number | undefined => {
  const pid = Number(contents.split(':')[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : undefined;
};

/**
 * Removes a lock whose owner died or stopped refreshing it. The file is checked again right before
 * it goes, so a lock another worker has just taken is left alone.
 */
const removeIfStale = async (lockPath: string, log: ToolingLog): Promise<void> => {
  try {
    const before = await fs.stat(lockPath);
    const ownerPid = readOwnerPid(await fs.readFile(lockPath, 'utf8'));
    const isAbandoned = ownerPid === undefined || !isProcessAlive(ownerPid);
    if (!isAbandoned && Date.now() - before.mtimeMs <= STALE_AFTER_MS) return;

    const after = await fs.stat(lockPath);
    if (after.ino !== before.ino || after.mtimeMs !== before.mtimeMs) return;

    await fs.unlink(lockPath);
    log.warning(`Removed the stale Cloud login lock of process ${ownerPid ?? 'unknown'}`);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      log.debug(`Could not check the Cloud login lock for staleness: ${err.message}`);
    }
  }
};

const acquire = async (
  lockPath: string,
  token: string,
  deadline: number,
  log: ToolingLog
): Promise<boolean> => {
  while (true) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      try {
        await handle.writeFile(token, 'utf8');
      } finally {
        await handle.close();
      }
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST') {
        log.debug(`Could not create the Cloud login lock: ${err.message}`);
        return false;
      }
    }

    if (Date.now() >= deadline) return false;
    await removeIfStale(lockPath, log);
    await delay(Math.min(POLL_INTERVAL_MS + Math.random() * POLL_JITTER_MS, deadline - Date.now()));
    if (Date.now() >= deadline) return false;
  }
};

const startHeartbeat = (lockPath: string, token: string): ReturnType<typeof setInterval> => {
  const timer = setInterval(() => {
    void (async () => {
      try {
        if ((await fs.readFile(lockPath, 'utf8')) !== token) return;
        const now = new Date();
        await fs.utimes(lockPath, now, now);
      } catch {
        // The lock is gone or unreadable, releasing it below will sort that out.
      }
    })();
  }, HEARTBEAT_INTERVAL_MS);
  // Never hold the process open just to refresh a lock. Under jsdom the timer is a plain number.
  if (typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();
  return timer;
};

const release = async (lockPath: string, token: string, log: ToolingLog): Promise<void> => {
  try {
    if ((await fs.readFile(lockPath, 'utf8')) !== token) return;
    await fs.unlink(lockPath);
  } catch (err) {
    if (err.code !== 'ENOENT') log.debug(`Could not release the Cloud login lock: ${err.message}`);
  }
};

/**
 * Runs 'run' while holding the lock for 'key', so that only one process at a time logs in as that
 * user. Waiting ends at 'deadline', and a worker that cannot take the lock by then runs anyway,
 * since a login without a lock still beats a test that fails for want of one. Callers should look
 * in the cache again inside 'run': the holder they waited for has usually just filled it.
 *
 * Not reentrant: 'run' must not take the same lock again.
 */
export const withCloudLoginLock = async <T>(
  {
    dir,
    key,
    deadline,
    log,
  }: {
    dir: string;
    key: string;
    deadline: number;
    log: ToolingLog;
  },
  run: () => Promise<T>
): Promise<T> => {
  const token = `${process.pid}:${randomUUID()}`;
  const startedAt = Date.now();

  let lockPath: string;
  let isLocked: boolean;
  try {
    lockPath = getLockPath(dir, key);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    isLocked = await acquire(lockPath, token, deadline, log);
  } catch (err) {
    log.debug(`Cloud logins are not serialized, '${dir}' is not usable: ${err.message}`);
    return run();
  }

  if (!isLocked) {
    log.warning(
      `Logging in to Cloud for '${key}' without the lock, it was not free after ${
        Date.now() - startedAt
      } ms`
    );
    return run();
  }

  const waitedMs = Date.now() - startedAt;
  // Logged so that a run tells how much the workers queued behind each other.
  if (waitedMs > POLL_INTERVAL_MS) {
    log.debug(`Waited ${waitedMs} ms for the Cloud login lock for '${key}'`);
  }

  const heartbeat = startHeartbeat(lockPath, token);
  try {
    return await run();
  } finally {
    clearInterval(heartbeat);
    await release(lockPath, token, log);
  }
};
