/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScopedModel } from '@kbn/agent-builder-server';
import type {
  BoundInferenceClient,
  ChatCompleteAPI,
  InferenceConnector,
} from '@kbn/inference-common';
import { InferenceChatModel } from '@kbn/inference-langchain';
import {
  decideMatchOutcome,
  type MatchOutcome,
} from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/decide_match_outcome';
import {
  HUNT_MATCH_MAX_ROWS,
  validateHuntMatch,
  type HuntMatchValidation,
} from '@kbn/alertzero-plugin/server/services/watches/hunt/validation/validate_hunt_match';
import { HUNT_CALL_DEADLINE_MS } from './score';
import type { MatchRun, MatchValidationExample, MatchValidationOutput } from './types';

const TRANSPORT_RETRY_DELAY_MS = 2_000;
const TRANSPORT_ERROR_CODES: ReadonlySet<string> = new Set([
  'ECONNABORTED',
  'ECONNRESET',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);
const TRANSPORT_ERROR_MESSAGE =
  /ECONNRESET|ETIMEDOUT|socket hang up|fetch failed|other side closed/i;

interface Usage {
  input_tokens: number;
  output_tokens: number;
}

interface ErrorFields {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  meta?: { status?: unknown };
  cause?: unknown;
}

const statusOf = ({ status, statusCode, meta }: ErrorFields): number | undefined =>
  [status, statusCode, meta?.status].find((value): value is number => typeof value === 'number');

const isTransportError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const fields = error as ErrorFields;
  const status = statusOf(fields);
  if (status !== undefined) return status === 429 || status >= 500;
  if (fields.name === 'TimeoutError') return true;
  if (typeof fields.code === 'string' && TRANSPORT_ERROR_CODES.has(fields.code)) return true;
  if (typeof fields.message === 'string' && TRANSPORT_ERROR_MESSAGE.test(fields.message)) {
    return true;
  }
  return isTransportError(fields.cause);
};

// `maxRetries: 0` leaves the one retry below as the only one, so each attempt is a single call.
const recordingModel = (
  connector: InferenceConnector,
  inferenceClient: BoundInferenceClient,
  usage: Usage
): ScopedModel => {
  const chatComplete = (async (options: Parameters<BoundInferenceClient['chatComplete']>[0]) => {
    const response = await inferenceClient.chatComplete({ ...options, stream: false });
    usage.input_tokens += response.tokens?.prompt ?? 0;
    usage.output_tokens += response.tokens?.completion ?? 0;
    return response;
  }) as unknown as ChatCompleteAPI;

  return {
    connector,
    inferenceClient,
    chatModel: new InferenceChatModel({ connector, chatComplete, maxRetries: 0 }),
  };
};

const outcomeOf = (
  { input }: MatchValidationExample,
  answer?: HuntMatchValidation
): MatchOutcome => {
  const rows = {
    budgetSpent: false,
    callFailed: answer === undefined,
    rowLimitReached: input.row_limit_reached,
    rowsMatched: input.rows.length,
    rowsShown: Math.min(input.rows.length, HUNT_MATCH_MAX_ROWS),
  };
  return answer
    ? decideMatchOutcome({ ...rows, verdict: answer.verdict, severity: answer.severity })
    : decideMatchOutcome(rows);
};

type Attempt =
  | { ok: true; latency_ms: number; usage: Usage; validation: HuntMatchValidation }
  | { ok: false; latency_ms: number; error: unknown };

const callOnce = async (
  example: MatchValidationExample,
  connector: InferenceConnector,
  inferenceClient: BoundInferenceClient
): Promise<Attempt> => {
  const usage: Usage = { input_tokens: 0, output_tokens: 0 };
  const startedAt = Date.now();
  try {
    const validation = await validateHuntMatch({
      model: recordingModel(connector, inferenceClient, usage),
      input: example.input,
    });
    return { ok: true, latency_ms: Date.now() - startedAt, usage, validation };
  } catch (error) {
    return { ok: false, latency_ms: Date.now() - startedAt, error };
  }
};

const runOnce = async ({
  example,
  connector,
  inferenceClient,
  retryDelayMs,
}: {
  example: MatchValidationExample;
  connector: InferenceConnector;
  inferenceClient: BoundInferenceClient;
  retryDelayMs: number;
}): Promise<MatchRun> => {
  let attempts = 1;
  let attempt = await callOnce(example, connector, inferenceClient);
  if (!attempt.ok && isTransportError(attempt.error)) {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    attempts = 2;
    attempt = await callOnce(example, connector, inferenceClient);
  }

  if (attempt.ok) {
    const { latency_ms: latencyMs, usage, validation } = attempt;
    // The hunt drops a verdict that arrives after its call deadline, so it settles nothing here.
    const inTime = latencyMs <= HUNT_CALL_DEADLINE_MS;
    return {
      ok: true,
      latency_ms: latencyMs,
      attempts,
      ...usage,
      ...validation,
      outcome: outcomeOf(example, inTime ? validation : undefined),
    };
  }
  const { error } = attempt;
  return {
    ok: false,
    latency_ms: attempt.latency_ms,
    attempts,
    failure: isTransportError(error) ? 'transport' : 'other',
    error: error instanceof Error ? error.message : String(error),
    outcome: outcomeOf(example),
  };
};

/** Validates one case `runs` times at once with the shipped validator and settles each run's outcome. */
export const runMatchValidation = async ({
  example,
  runs,
  connector,
  inferenceClient,
  retryDelayMs = TRANSPORT_RETRY_DELAY_MS,
}: {
  example: MatchValidationExample;
  runs: number;
  connector: InferenceConnector;
  inferenceClient: BoundInferenceClient;
  retryDelayMs?: number;
}): Promise<MatchValidationOutput> => ({
  case_id: example.id,
  runs: await Promise.all(
    Array.from({ length: runs }, () =>
      runOnce({ example, connector, inferenceClient, retryDelayMs })
    )
  ),
});
