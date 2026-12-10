/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isRateLimited, withRateLimitRetry } from './rate_limit';
import type { CallGithubTool } from './import_github';

const TOO_MANY = 'Streamable HTTP error: Error POSTing to endpoint: too many requests';
const options = { sleep: async () => undefined, minGapMs: 0, random: () => 0 };

describe('isRateLimited', () => {
  it('knows the connector wording', () => {
    expect(isRateLimited(TOO_MANY)).toBe(true);
    expect(isRateLimited('HTTP 429')).toBe(true);
    expect(isRateLimited('404 not found')).toBe(false);
    expect(isRateLimited(undefined)).toBe(false);
  });
});

describe('withRateLimitRetry', () => {
  it('tries a rate-limited call again and returns the answer', async () => {
    const calls: string[] = [];
    const slept: number[] = [];
    const callTool: CallGithubTool = async (name) => {
      calls.push(name);
      return calls.length < 3
        ? { status: 'error', message: TOO_MANY }
        : { status: 'ok', data: 'fine' };
    };
    const wrapped = withRateLimitRetry(callTool, {
      ...options,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    expect(await wrapped('get_file_contents', {})).toEqual({ status: 'ok', data: 'fine' });
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([1000, 2000]);
  });

  it('gives the rate-limit error back after the last retry', async () => {
    const callTool = jest.fn(async () => ({ status: 'error' as const, message: TOO_MANY }));
    const response = await withRateLimitRetry(callTool, { ...options, retries: 2 })('x', {});
    expect(response.message).toBe(TOO_MANY);
    expect(callTool).toHaveBeenCalledTimes(3);
  });

  it('does not retry other errors, and turns a throw into an error answer', async () => {
    const missing = jest.fn(async () => ({ status: 'error' as const, message: 'not found' }));
    await withRateLimitRetry(missing, options)('x', {});
    expect(missing).toHaveBeenCalledTimes(1);
    const throwing: CallGithubTool = async () => {
      throw new Error('boom');
    };
    expect(await withRateLimitRetry(throwing, options)('x', {})).toEqual({
      status: 'error',
      message: 'boom',
    });
  });
});
