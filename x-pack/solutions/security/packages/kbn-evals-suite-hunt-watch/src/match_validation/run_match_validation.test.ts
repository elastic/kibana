/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InferenceConnectorType } from '@kbn/inference-common';
import type { BoundInferenceClient, InferenceConnector } from '@kbn/inference-common';
import { runMatchValidation } from './run_match_validation';
import { scoreCase } from './score';
import type { MatchValidationExample } from './types';

const connector = {
  type: InferenceConnectorType.Inference,
  name: 'GPT-6 Sol',
  connectorId: '.openai-gpt-6-sol-chat_completion',
  config: {},
  capabilities: {},
  isInferenceEndpoint: true,
} as unknown as InferenceConnector;

const example = (rowCount: number): MatchValidationExample => ({
  id: 'cron-attack',
  input: {
    attack_story: 'The web server worker spawns a shell and adds a cron entry.',
    technique: { id: 'T1053.003', name: 'Cron' },
    esql: 'FROM logs-* | WHERE file.path LIKE "/etc/cron*" | LIMIT 25',
    rows: Array.from({ length: rowCount }, (_, index) => ({
      id: `row-${String(index + 1).padStart(2, '0')}`,
      fields: { 'file.path': '/etc/cron.d/job', 'process.command_line': 'sh -c crontab -' },
    })),
    row_limit_reached: rowCount === 25,
  },
  output: {
    label: 'malicious',
    severity: { min: 'high', max: 'critical' },
    key_row_ids: ['row-01'],
    expected_outcomes: rowCount === 25 ? ['needs_review'] : ['suspected', 'needs_review'],
  },
  metadata: { pair: 'cron', tags: [], note: '' },
});

const answer = (args: Record<string, unknown>) => ({
  content: '',
  toolCalls: [{ toolCallId: 'call-1', function: { name: 'extract', arguments: args } }],
  tokens: { prompt: 1200, completion: 80, total: 1280 },
});

const ATTACK = answer({
  verdict: 'needs_more_work',
  severity: 'high',
  reason: 'The web server account installs a crontab.',
  row_ids: ['r1'],
});

const httpError = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), { status });

const clientAnswering = (...responses: Array<object | Error>) => {
  const chatComplete = jest.fn();
  for (const response of responses) {
    if (response instanceof Error) chatComplete.mockRejectedValueOnce(response);
    else chatComplete.mockResolvedValueOnce(response);
  }
  return { chatComplete, inferenceClient: { chatComplete } as unknown as BoundInferenceClient };
};

const runOnce = (rowCount: number, inferenceClient: BoundInferenceClient) =>
  runMatchValidation({
    example: example(rowCount),
    runs: 1,
    connector,
    inferenceClient,
    retryDelayMs: 0,
  });

describe('runMatchValidation', () => {
  it('validates each run with the shipped validator and settles it by the shipped outcome rules', async () => {
    const { inferenceClient } = clientAnswering(ATTACK, ATTACK);

    const output = await runMatchValidation({
      example: example(2),
      runs: 2,
      connector,
      inferenceClient,
      retryDelayMs: 0,
    });

    expect(output.case_id).toBe('cron-attack');
    expect(output.runs).toHaveLength(2);
    expect(output.runs[0].verdict_retry).toBeUndefined();
    expect(output.runs[0]).toMatchObject({
      ok: true,
      verdict: 'needs_more_work',
      severity: 'high',
      row_ids: ['row-01'],
      input_tokens: 1200,
      output_tokens: 80,
      outcome: {
        outcome: 'suspected',
        severity: 'high',
        reason_code: 'attack',
        verdict: 'needs_more_work',
      },
    });
  });

  it('calls the model at the row limit and keeps its verdict beside the row limit outcome', async () => {
    const { chatComplete, inferenceClient } = clientAnswering(ATTACK);

    const { runs } = await runOnce(25, inferenceClient);

    expect(chatComplete).toHaveBeenCalledTimes(1);
    expect(runs[0]).toMatchObject({
      ok: true,
      verdict: 'needs_more_work',
      outcome: {
        outcome: 'needs_review',
        severity: 'low',
        reason_code: 'row_limit',
        verdict: 'needs_more_work',
      },
    });
  });

  it.each([
    ['a 503', httpError(503)],
    ['a 500', httpError(500)],
    ['a 429', httpError(429)],
    [
      'a timeout',
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      }),
    ],
  ])(
    'settles %s on the first call as check_failed, as the hunt does, and keeps the retried answer for verdict stats only',
    async (_name, error) => {
      const { chatComplete, inferenceClient } = clientAnswering(error, ATTACK);

      const output = await runOnce(2, inferenceClient);
      const score = scoreCase(example(2), output);

      expect(chatComplete).toHaveBeenCalledTimes(2);
      expect(output.runs[0]).toMatchObject({
        ok: false,
        failure: 'transport',
        outcome: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
        verdict_retry: { ok: true, verdict: 'needs_more_work' },
      });
      expect({ outcomes: score.outcomes, caught: score.verdicts.needs_more_work }).toEqual({
        outcomes: { suspected: 0, needs_review: 1 },
        caught: 1,
      });
    }
  );

  it('ends check_failed after a second transport error, with no third call', async () => {
    const { chatComplete, inferenceClient } = clientAnswering(httpError(429), httpError(429));

    const { runs } = await runOnce(2, inferenceClient);

    expect(chatComplete).toHaveBeenCalledTimes(2);
    expect(runs[0]).toMatchObject({
      ok: false,
      failure: 'transport',
      outcome: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
      verdict_retry: { ok: false, failure: 'transport' },
    });
  });

  it.each([
    [
      'an answer that fails the schema',
      answer({ verdict: 'maybe', severity: 'high', reason: 'Unsure.', row_ids: [] }),
    ],
    [
      'an answer with no tool call',
      { content: 'needs_more_work', toolCalls: [], tokens: undefined },
    ],
    ['a request the server rejects', httpError(400)],
  ])('ends check_failed on %s without a retry', async (_name, response) => {
    const { chatComplete, inferenceClient } = clientAnswering(response, ATTACK);

    const { runs } = await runOnce(2, inferenceClient);

    expect(chatComplete).toHaveBeenCalledTimes(1);
    expect(runs[0].verdict_retry).toBeUndefined();
    expect(runs[0]).toMatchObject({
      ok: false,
      failure: 'other',
      outcome: { outcome: 'needs_review', reason_code: 'check_failed' },
    });
  });

  it('records how long the first call took', async () => {
    const chatComplete = jest.fn(
      () => new Promise((resolve) => setTimeout(() => resolve(ATTACK), 40))
    );

    const { runs } = await runOnce(2, { chatComplete } as unknown as BoundInferenceClient);

    expect(runs[0].latency_ms).toBeGreaterThanOrEqual(35);
  });

  describe('against the deadline the hunt gives each call', () => {
    let now = 0;

    beforeEach(() => {
      now = Date.UTC(2026, 11, 21);
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    /** A client whose answer takes `ms` of wall time. */
    const answeringAfter = (ms: number) =>
      ({
        chatComplete: jest.fn(async () => {
          now += ms;
          return ATTACK;
        }),
      }) as unknown as BoundInferenceClient;

    it('keeps the first call latency and outcome when a transport error is retried', async () => {
      const chatComplete = jest
        .fn()
        .mockImplementationOnce(async () => {
          now += 1_000;
          throw httpError(503);
        })
        .mockImplementationOnce(async () => {
          now += 19_000;
          return ATTACK;
        });

      const output = await runOnce(2, { chatComplete } as unknown as BoundInferenceClient);
      const [run] = output.runs;

      expect({
        latency: run.latency_ms,
        outcome: run.outcome,
        retry: run.verdict_retry?.ok ? run.verdict_retry.latency_ms : undefined,
        slow: scoreCase(example(2), output).slow_runs,
      }).toEqual({
        latency: 1_000,
        outcome: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
        retry: 19_000,
        slow: 0,
      });
    });

    it.each([
      {
        took: 19_000,
        outcome: {
          outcome: 'suspected',
          severity: 'high',
          reason_code: 'attack',
          verdict: 'needs_more_work',
        },
        suspected: 1,
        slow: 0,
      },
      {
        took: 21_000,
        outcome: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
        suspected: 0,
        slow: 1,
      },
    ])(
      'scores a correct attack verdict that took $took ms by the outcome the hunt records',
      async ({ took, outcome, suspected, slow }) => {
        const output = await runOnce(2, answeringAfter(took));
        const [run] = output.runs;
        const score = scoreCase(example(2), output);

        expect({
          latency: run.latency_ms,
          verdict: run.ok ? run.verdict : undefined,
          rowIds: run.ok ? run.row_ids : undefined,
          outcome: run.outcome,
          suspected: score.outcomes.suspected,
          caught: score.verdicts.needs_more_work,
          slow: score.slow_runs,
        }).toEqual({
          latency: took,
          verdict: 'needs_more_work',
          rowIds: ['row-01'],
          outcome,
          suspected,
          caught: 1,
          slow,
        });
      }
    );
  });
});
