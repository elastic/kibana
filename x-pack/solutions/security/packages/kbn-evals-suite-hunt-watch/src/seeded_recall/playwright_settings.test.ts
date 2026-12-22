/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_RULE_INTERVAL_MS, PER_HUNT_MS } from './harness/phases';
import {
  HUNT_WATCH_MIN_TIMEOUT_MS,
  HUNT_WATCH_TIMEOUT_MS,
  pinSingleRepetition,
} from './playwright_settings';

describe('pinSingleRepetition', () => {
  it('overrides a global EVAL_REPETITIONS>1 and says so', () => {
    const env: NodeJS.ProcessEnv = { EVAL_REPETITIONS: '3' };
    const warn = jest.fn();
    pinSingleRepetition(env, warn);
    expect(env.EVAL_REPETITIONS).toBe('1');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EVAL_REPETITIONS=3'));
  });

  it('pins an unset env to 1 without warning', () => {
    const env: NodeJS.ProcessEnv = {};
    const warn = jest.fn();
    pinSingleRepetition(env, warn);
    expect(env.EVAL_REPETITIONS).toBe('1');
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves an explicit 1 alone without warning', () => {
    const env: NodeJS.ProcessEnv = { EVAL_REPETITIONS: '1' };
    const warn = jest.fn();
    pinSingleRepetition(env, warn);
    expect(env.EVAL_REPETITIONS).toBe('1');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('playwright budget sized from the fixture count', () => {
  it(`timeout ${HUNT_WATCH_TIMEOUT_MS}ms covers the C1 rule-interval wait plus reports x phases`, () => {
    expect(HUNT_WATCH_MIN_TIMEOUT_MS).toBe(MAX_RULE_INTERVAL_MS + PER_HUNT_MS * 14 * 3);
    expect(HUNT_WATCH_TIMEOUT_MS).toBeGreaterThanOrEqual(HUNT_WATCH_MIN_TIMEOUT_MS);
  });

  it('keeps headroom over the minimum for ingest, refresh and setup', () => {
    expect(HUNT_WATCH_TIMEOUT_MS - HUNT_WATCH_MIN_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60_000);
  });
});
