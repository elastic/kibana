/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import {
  HUNT_REPORTS_PER_PHASE,
  MAX_RULE_INTERVAL_MS,
  PER_HUNT_MS,
  PHASES,
} from './harness/phases';
import {
  HUNT_WATCH_MIN_TIMEOUT_MS,
  HUNT_WATCH_TIMEOUT_MS,
  SEEDED_RECALL_SPEC,
  NOT_SEEDED_RECALL_SPEC,
  pinSingleRepetition,
} from './playwright_settings';
import { SLOT_WAIT_BUDGET_MS, SWEEP_BUDGET_MS } from './harness/hunt_client';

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
  const allHuntsMs = PER_HUNT_MS * HUNT_REPORTS_PER_PHASE * PHASES.length;

  it(`timeout ${HUNT_WATCH_TIMEOUT_MS}ms covers the C1 rule-interval wait plus reports x phases`, () => {
    expect(HUNT_WATCH_MIN_TIMEOUT_MS).toBe(MAX_RULE_INTERVAL_MS + allHuntsMs);
    expect(HUNT_WATCH_TIMEOUT_MS).toBeGreaterThanOrEqual(HUNT_WATCH_MIN_TIMEOUT_MS);
  });

  it('keeps the slot waits and the sweeps inside the test timeout', () => {
    expect(SWEEP_BUDGET_MS).toBeGreaterThanOrEqual(allHuntsMs + SLOT_WAIT_BUDGET_MS);
    expect(MAX_RULE_INTERVAL_MS + SWEEP_BUDGET_MS).toBeLessThan(HUNT_WATCH_TIMEOUT_MS);
  });

  it('fits the pipeline step with the report reserve and setup', () => {
    const { suites } = JSON.parse(
      readFileSync(
        join(__dirname, '../../../../../../../.buildkite/pipelines/evals/evals.suites.json'),
        'utf8'
      )
    ) as { suites: Array<{ id: string; stepTimeoutInMinutes?: number }> };
    const step = suites.find(({ id }) => id === 'hunt-watch-seeded-recall')?.stepTimeoutInMinutes;
    const reserveMs = 10 * 60_000;
    const setupMs = 4 * 60_000;
    expect(HUNT_WATCH_TIMEOUT_MS + reserveMs + setupMs).toBeLessThanOrEqual(step! * 60_000);
  });

  it('keeps headroom over the minimum for ingest, refresh and setup', () => {
    expect(HUNT_WATCH_TIMEOUT_MS - HUNT_WATCH_MIN_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60_000);
  });
});

describe('spec split between the two playwright configs', () => {
  const specs = readdirSync(join(__dirname, '../../evals')).map((f) => `/repo/evals/${f}`);
  const selected = (ignore: RegExp) => specs.filter((s) => !ignore.test(s));

  it('runs the seeded sweep in one config and every other spec in the other', () => {
    const main = selected(SEEDED_RECALL_SPEC);
    const seeded = selected(NOT_SEEDED_RECALL_SPEC);
    expect(seeded).toEqual(['/repo/evals/hunt_watch_seeded_recall.spec.ts']);
    expect(main).toContain('/repo/evals/hunt_watch.spec.ts');
    expect([...main, ...seeded].sort()).toEqual([...specs].sort());
  });
});
