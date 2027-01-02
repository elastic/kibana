/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolTimeoutError } from './with_tool_deadline';
import { withToolDeadline, isToolTimeoutError } from './with_tool_deadline';

describe('withToolDeadline', () => {
  it('returns the result when no timeout is set', async () => {
    await expect(withToolDeadline(async () => 'done', undefined)).resolves.toBe('done');
  });

  it('returns the result when it settles before the deadline', async () => {
    await expect(withToolDeadline(async () => 'done', 1_000)).resolves.toBe('done');
  });

  it('rejects with a ToolTimeoutError carrying the limit when the deadline passes first', async () => {
    const never = () => new Promise<string>(() => {});

    const error = await withToolDeadline(never, 10).catch((e) => e);

    expect(isToolTimeoutError(error)).toBe(true);
    expect((error as ToolTimeoutError).timeoutMs).toBe(10);
  });

  it('propagates the original error when the call fails before the deadline', async () => {
    const failure = new Error('boom');

    await expect(withToolDeadline(() => Promise.reject(failure), 1_000)).rejects.toBe(failure);
  });
});
