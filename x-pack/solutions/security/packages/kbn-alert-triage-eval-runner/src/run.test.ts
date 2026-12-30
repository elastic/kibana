/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { RetryableError } from './decision_client';
import { buildPlan } from './plan';
import type { PlanOptions } from './plan';
import { guardSend, readResults, runPlan } from './run';
import type { RunOptions } from './run';
import { attackRecord } from './test_helpers';

const planOptions: PlanOptions = {
  target: 'decision',
  split: 'test',
  includeMiddle: false,
  seed: 's',
  batchSize: 1,
  repeats: 1,
  fields: ['analysis'],
  contexts: ['name'],
  redact: [false],
  arms: ['alert_only'],
  esql: [false],
};

const plan = buildPlan(
  [attackRecord({ id: 'a' }), attackRecord({ id: 'b' }), attackRecord({ id: 'c' })],
  planOptions
);

const answer = (attackProbability: number, confidence: number) => ({
  attackProbability,
  confidence,
  probabilities: { true_positive: attackProbability },
  extras: {},
});

const outFile = (): string =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eval-runner-')), 'results.jsonl');

const options = (overrides: Partial<RunOptions>): RunOptions => ({
  plan,
  send: async () => [answer(0.01, 0.95)],
  outFile: outFile(),
  maxConsecutiveErrors: 2,
  maxAttempts: 3,
  sleep: async () => undefined,
  now: () => 0,
  ...overrides,
});

describe('guardSend', () => {
  const frozenVariants = plan.variants.map((variant) => variant.variantKey);
  const ok = {
    es: 'http://es',
    endpoint: 'jev',
    confirmCalls: plan.calls,
    maxCalls: plan.calls,
    frozenVariants,
  };

  it('allows a send only when the confirmed count equals the planned count and fits the cap', () => {
    expect(() => guardSend(plan, ok)).not.toThrow();
    expect(() => guardSend(plan, { ...ok, confirmCalls: plan.calls - 1 })).toThrow('confirm-calls');
    expect(() => guardSend(plan, { ...ok, confirmCalls: undefined })).toThrow('confirm-calls');
    expect(() => guardSend(plan, { ...ok, maxCalls: plan.calls - 1 })).toThrow('max-calls');
    expect(() => guardSend(plan, { ...ok, maxCalls: undefined })).toThrow('max-calls');
  });

  it('needs an explicit endpoint and cluster', () => {
    expect(() => guardSend(plan, { ...ok, endpoint: undefined })).toThrow('--endpoint');
    expect(() => guardSend(plan, { ...ok, es: undefined })).toThrow('--es');
  });

  it('keeps the test split for variants frozen on dev', () => {
    expect(() => guardSend(plan, { ...ok, frozenVariants: undefined })).toThrow('frozen');
    expect(() => guardSend(plan, { ...ok, frozenVariants: ['another variant'] })).toThrow('frozen');
    expect(() =>
      guardSend({ ...plan, split: 'dev' }, { ...ok, frozenVariants: undefined })
    ).not.toThrow();
  });

  it('refuses to send to the language model', () => {
    expect(() => guardSend({ ...plan, target: 'llm' }, ok)).toThrow('not implemented');
  });
});

describe('runPlan', () => {
  it('records a lane per alert and skips calls already done when run again', async () => {
    const file = outFile();
    const send = jest.fn(async () => [answer(0.01, 0.95)]);
    expect(await runPlan(options({ outFile: file, send }))).toMatchObject({ sent: 3, skipped: 0 });
    expect(readResults(file).map((row) => row.lane)).toEqual(['benign', 'benign', 'benign']);
    expect(await runPlan(options({ outFile: file, send }))).toMatchObject({ sent: 0, skipped: 3 });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('retries a retryable failure and gives up after the attempt limit', async () => {
    let calls = 0;
    const send = async () => {
      calls += 1;
      throw new RetryableError('status 429');
    };
    const outcome = await runPlan(options({ send, maxConsecutiveErrors: 99 }));
    expect(calls).toBe(9);
    expect(outcome.failed).toBe(3);
  });

  it('does not retry a non-retryable failure', async () => {
    let calls = 0;
    const send = async () => {
      calls += 1;
      throw new Error('status 400');
    };
    await runPlan(options({ send, maxConsecutiveErrors: 99 }));
    expect(calls).toBe(3);
  });

  it('stops after the allowed run of consecutive errors, and redoes failed calls next time', async () => {
    const file = outFile();
    const failing = async () => {
      throw new Error('status 400');
    };
    const outcome = await runPlan(options({ outFile: file, send: failing }));
    expect(outcome).toMatchObject({ failed: 2, stoppedEarly: true });
    const rerun = await runPlan(options({ outFile: file }));
    expect(rerun.sent).toBe(3);
  });

  it('puts an alert in the middle lane when most probability is on the third answer', async () => {
    const file = outFile();
    const third = async () => [
      {
        attackProbability: 0.04,
        confidence: 0.99,
        probabilities: { true_positive: 0.04, false_positive: 0.06, not_enough_evidence: 0.9 },
        extras: {},
      },
    ];
    await runPlan(options({ outFile: file, send: third }));
    expect(readResults(file).map((row) => row.lane)).toEqual(['middle', 'middle', 'middle']);
  });
});

describe('call order', () => {
  const repeated = buildPlan([attackRecord({ id: 'a' }), attackRecord({ id: 'b' })], {
    ...planOptions,
    repeats: 3,
  });
  const orderOf = async (backToBack: boolean): Promise<string[]> => {
    const file = outFile();
    await runPlan(options({ plan: repeated, outFile: file, backToBack }));
    return readResults(file).map((row) => `${row.recordId}${row.repeat}`);
  };

  it('sends one full pass per repeat by default', async () => {
    expect(await orderOf(false)).toEqual(['a0', 'b0', 'a1', 'b1', 'a2', 'b2']);
  });

  it('sends the repeats of a request one after the other when asked', async () => {
    expect(await orderOf(true)).toEqual(['a0', 'a1', 'a2', 'b0', 'b1', 'b2']);
  });
});
