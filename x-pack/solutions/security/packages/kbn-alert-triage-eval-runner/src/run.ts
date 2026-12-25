/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import type { AlertAnswer } from './decision_client';
import { RetryableError } from './decision_client';
import { laneOf, nonBenignProbabilityOf } from './lanes';
import type { Lane } from './lanes';
import type { Plan, PlannedRequest } from './plan';

export interface ResultRow {
  requestId: string;
  variantKey: string;
  recordId: string;
  repeat: number;
  batchSize: number;
  attackProbability?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
  extras?: Record<string, Record<string, number>>;
  lane?: Lane;
  latencyMs: number;
  error?: string;
}

export type Send = (request: PlannedRequest) => Promise<AlertAnswer[]>;

export interface RunOptions {
  plan: Plan;
  send: Send;
  outFile: string;
  maxConsecutiveErrors: number;
  maxAttempts: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  backToBack?: boolean;
}

export interface RunOutcome {
  sent: number;
  skipped: number;
  failed: number;
  stoppedEarly: boolean;
}

export const guardSend = (
  plan: Plan,
  guards: {
    confirmCalls?: number;
    maxCalls?: number;
    endpoint?: string;
    es?: string;
    frozenVariants?: readonly string[];
  }
): void => {
  if (plan.target !== 'decision') {
    throw new Error('sending to the language model is not implemented: the route is not chosen');
  }
  if (plan.split === 'test') {
    const notFrozen = plan.variants
      .map((variant) => variant.variantKey)
      .filter((key) => !guards.frozenVariants?.includes(key));
    if (notFrozen.length) {
      throw new Error(
        `the test split is only for frozen variants chosen on dev; not frozen: ${notFrozen.join(', ')}`
      );
    }
  }
  if (!guards.endpoint || !guards.es) throw new Error('sending needs --endpoint and --es');
  if (guards.confirmCalls !== plan.calls) {
    throw new Error(
      `--confirm-calls must equal the planned call count (${plan.calls}); got ${guards.confirmCalls ?? 'nothing'}`
    );
  }
  if (guards.maxCalls === undefined || plan.calls > guards.maxCalls) {
    throw new Error(
      `the plan has ${plan.calls} calls; --max-calls ${guards.maxCalls ?? 'unset'} is lower`
    );
  }
};

const readRows = (file: string): ResultRow[] =>
  fs.existsSync(file)
    ? fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line) as ResultRow)
    : [];

export const readResults = readRows;

const keyOf = (requestId: string, repeat: number): string => `${requestId}#${repeat}`;

const append = (file: string, rows: ResultRow[]): void => {
  fs.appendFileSync(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
};

const answerWithRetry = async (
  options: RunOptions,
  request: PlannedRequest
): Promise<AlertAnswer[]> => {
  const attempt = async (tries: number): Promise<AlertAnswer[]> => {
    try {
      return await options.send(request);
    } catch (error) {
      if (!(error instanceof RetryableError) || tries >= options.maxAttempts) throw error;
      await options.sleep(1000 * 2 ** (tries - 1));
      return attempt(tries + 1);
    }
  };
  return attempt(1);
};

const rowsFor = (
  request: PlannedRequest,
  repeat: number,
  latencyMs: number,
  answers: AlertAnswer[] | string
): ResultRow[] =>
  request.recordIds.map((recordId, index) => {
    const base = {
      requestId: request.requestId,
      variantKey: request.variantKey,
      recordId,
      repeat,
      batchSize: request.recordIds.length,
      latencyMs,
    };
    if (typeof answers === 'string') return { ...base, error: answers };
    const { attackProbability, confidence, probabilities, extras } = answers[index];
    return {
      ...base,
      attackProbability,
      confidence,
      probabilities,
      ...(Object.keys(extras).length ? { extras } : {}),
      lane: laneOf(
        attackProbability,
        confidence,
        request.recordIds.length,
        nonBenignProbabilityOf(attackProbability, probabilities)
      ),
    };
  });

export const runPlan = async (options: RunOptions): Promise<RunOutcome> => {
  const done = new Set(
    readRows(options.outFile)
      .filter((row) => !row.error)
      .map((row) => keyOf(row.requestId, row.repeat))
  );
  const outcome: RunOutcome = { sent: 0, skipped: 0, failed: 0, stoppedEarly: false };
  let consecutiveErrors = 0;
  const repeatsOf = (request: Plan['requests'][number]) =>
    Array.from({ length: options.plan.repeats }, (_, repeat) => ({ request, repeat }));
  const calls = options.backToBack
    ? options.plan.requests.flatMap(repeatsOf)
    : Array.from({ length: options.plan.repeats }, (_, repeat) =>
        options.plan.requests.map((request) => ({ request, repeat }))
      ).flat();
  for (const { request, repeat } of calls) {
    if (outcome.stoppedEarly) break;
    if (done.has(keyOf(request.requestId, repeat))) {
      outcome.skipped += 1;
    } else {
      const started = options.now();
      try {
        const answers = await answerWithRetry(options, request);
        append(options.outFile, rowsFor(request, repeat, options.now() - started, answers));
        outcome.sent += 1;
        consecutiveErrors = 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        append(options.outFile, rowsFor(request, repeat, options.now() - started, message));
        outcome.failed += 1;
        consecutiveErrors += 1;
        outcome.stoppedEarly = consecutiveErrors >= options.maxConsecutiveErrors;
      }
    }
  }
  return outcome;
};
