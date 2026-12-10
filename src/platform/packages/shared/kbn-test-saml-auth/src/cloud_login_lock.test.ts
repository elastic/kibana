/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * The lock is a file and a timer, so it is tested against the real file system.
 * @jest-environment node
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { ToolingLog } from '@kbn/tooling-log';
import { withCloudLoginLock } from './cloud_login_lock';

/** No process has this id, so a lock naming it is one whose owner is gone. */
const DEAD_PID = 999_999;

describe('withCloudLoginLock', () => {
  const log = new ToolingLog();
  const key = 'console.qa.cld.elstc.co|viewer@elastic.co';
  let dir: string;

  const lockFiles = async () => (await fs.readdir(dir)).filter((f) => f.endsWith('.login.lock'));

  const lockPath = async () => path.join(dir, (await lockFiles())[0]);

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kbn-cloud-login-lock-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const lock = <T>(run: () => Promise<T>, { deadlineMs = 10_000 }: { deadlineMs?: number } = {}) =>
    withCloudLoginLock({ dir, key, deadline: Date.now() + deadlineMs, log }, run);

  test('runs the body and leaves no lock behind', async () => {
    await expect(
      lock(async () => {
        expect(await lockFiles()).toHaveLength(1);
        return 'logged in';
      })
    ).resolves.toBe('logged in');

    expect(await lockFiles()).toHaveLength(0);
  });

  test('releases the lock when the body throws', async () => {
    await expect(lock(async () => Promise.reject(new Error('login failed')))).rejects.toThrow(
      'login failed'
    );

    expect(await lockFiles()).toHaveLength(0);
  });

  test('reports how long it waited for the lock', async () => {
    const debug: string[] = [];
    jest.spyOn(log, 'debug').mockImplementation((msg) => debug.push(String(msg)) > 0);

    // one of the two waits for the other and takes the lock once it is released
    await Promise.all([
      lock(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }),
      lock(async () => {}),
    ]);

    expect(debug.some((line) => /Waited \d+ ms for the Cloud login lock/.test(line))).toBe(true);
    jest.restoreAllMocks();
  });

  test('makes concurrent callers take turns', async () => {
    const events: string[] = [];
    const hold = (name: string) =>
      lock(async () => {
        events.push(`${name}:start`);
        await new Promise((resolve) => setTimeout(resolve, 150));
        events.push(`${name}:end`);
      });

    await Promise.all([hold('first'), hold('second')]);

    // whichever got there first, neither body overlaps the other
    expect(events).toEqual([
      events[0],
      events[0].replace(':start', ':end'),
      events[2],
      events[2].replace(':start', ':end'),
    ]);
    expect(new Set(events)).toEqual(
      new Set(['first:start', 'first:end', 'second:start', 'second:end'])
    );
    expect(await lockFiles()).toHaveLength(0);
  });

  test('uses a separate lock for each user', async () => {
    let isFirstRunning = false;
    const other = { dir, key: 'console.qa.cld.elstc.co|admin@elastic.co', log };

    await lock(async () => {
      isFirstRunning = true;
      // a different user does not wait for this one
      await withCloudLoginLock({ ...other, deadline: Date.now() + 1_000 }, async () => {
        expect(isFirstRunning).toBe(true);
        expect(await lockFiles()).toHaveLength(2);
      });
    });

    expect(await lockFiles()).toHaveLength(0);
  });

  test('runs without the lock when the holder does not release it in time', async () => {
    const warnings: string[] = [];
    jest.spyOn(log, 'warning').mockImplementation((msg) => warnings.push(String(msg)) > 0);

    let hasRunUnlocked = false;
    await lock(async () => {
      // the holder is still working, and the waiter's deadline is already close
      await withCloudLoginLock({ dir, key, deadline: Date.now() + 300, log }, async () => {
        hasRunUnlocked = true;
      });
    });

    expect(hasRunUnlocked).toBe(true);
    expect(warnings.some((w) => w.includes('without the lock'))).toBe(true);
    jest.restoreAllMocks();
  });

  test('takes over a lock whose owner is no longer running', async () => {
    await lock(async () => {
      await fs.writeFile(await lockPath(), `${DEAD_PID}:abandoned`, 'utf8');
    });
    // the abandoned lock is still there, the holder did not own it any more so it left it alone
    expect(await lockFiles()).toHaveLength(1);

    await expect(lock(async () => 'took over')).resolves.toBe('took over');
    expect(await lockFiles()).toHaveLength(0);
  });

  test('takes over a lock that stopped being refreshed', async () => {
    let heldPath = '';
    await lock(async () => {
      heldPath = await lockPath();
      // our own pid, so only the missing heartbeat marks it as abandoned
      await fs.writeFile(heldPath, `${process.pid}:stalled`, 'utf8');
      const longAgo = new Date(Date.now() - 10 * 60_000);
      await fs.utimes(heldPath, longAgo, longAgo);
    });

    await expect(lock(async () => 'took over')).resolves.toBe('took over');
    expect(await lockFiles()).toHaveLength(0);
  });

  test('leaves a fresh lock of a running process alone', async () => {
    const otherToken = `${process.pid}:someone-else`;
    await lock(async () => {
      await fs.writeFile(await lockPath(), otherToken, 'utf8');
    });

    // not stale, so the waiter gives up on the lock instead of stealing it
    let hasRunUnlocked = false;
    await withCloudLoginLock({ dir, key, deadline: Date.now() + 300, log }, async () => {
      hasRunUnlocked = true;
    });

    expect(hasRunUnlocked).toBe(true);
    expect(await fs.readFile(path.join(dir, (await lockFiles())[0]), 'utf8')).toBe(otherToken);
  });

  test('runs the body when the directory cannot be used', async () => {
    const file = path.join(dir, 'not-a-directory');
    await fs.writeFile(file, '', 'utf8');

    await expect(
      withCloudLoginLock({ dir: file, key, deadline: Date.now() + 1_000, log }, async () => 'ran')
    ).resolves.toBe('ran');
  });
});
