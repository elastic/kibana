/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withRunClock } from './run_clock';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('withRunClock', () => {
  it('gives every run the same time, and leaves dates made from a value alone', async () => {
    const read = async () => [Date.now(), new Date().toISOString(), new Date(5).getTime()];
    const first = await withRunClock(read);
    await sleep(5);

    expect(await withRunClock(read)).toEqual(first);
    expect(first[2]).toBe(5);
    expect(await withRunClock(async () => new Date() instanceof Date)).toBe(true);
  });

  it('still moves, so a handler that waits for a deadline ends', async () => {
    await withRunClock(async () => {
      const deadline = Date.now() + 1000;
      while (Date.now() < deadline) {
        await sleep(50);
      }
    });
  });

  it('restores the clock when the run throws', async () => {
    const original = Date;
    await expect(withRunClock(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(Date).toBe(original);
  });
});
