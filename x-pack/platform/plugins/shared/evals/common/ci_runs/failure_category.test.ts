/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { classifyFailure } from './failure_category';

describe('classifyFailure', () => {
  it('labels an assertion failure and picks the error line', () => {
    const log = `1) [eis-google-gemini-4-neon-effort-high] › connector_probe/register_evaluation.ts:40:32
      Error: expect(received).toEqual(expected) // deep equality
      - Expected  - 1
      + Received  + 10`;

    expect(classifyFailure({ state: 'failed', log })).toEqual({
      category: 'assertion',
      headline: 'Error: expect(received).toEqual(expected) // deep equality',
    });
  });

  it('labels connection failures as infrastructure, even when retries ran out', () => {
    const log = `report.md was not written: [POST - http://localhost:5620/internal/inference/prompt] request failed (attempt=1/8): undefined -- Status: N/A, Cause: fetch failed -- and ran out of retries`;

    expect(classifyFailure({ state: 'failed', log })?.category).toBe('infrastructure');
  });

  it.each([
    ['Error: Request failed with status 429 Too Many Requests', 'rate_limited'],
    ['Error: 401 Unauthorized: invalid api key', 'auth'],
    ['TimeoutError: page.waitForSelector: Timeout of 30000ms exceeded', 'timeout'],
    ['Error: something else went wrong', 'error'],
  ])('labels %j as %s', (log, category) => {
    expect(classifyFailure({ state: 'failed', log })?.category).toBe(category);
  });

  it('labels a timed out step without a log', () => {
    expect(classifyFailure({ state: 'timed_out' })).toEqual({ category: 'timeout' });
  });

  it('returns nothing without a log for other states', () => {
    expect(classifyFailure({ state: 'failed' })).toBeUndefined();
  });
});
