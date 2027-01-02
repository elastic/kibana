/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { ExecutionStatus, type WorkflowStepExecutionDto } from '@kbn/workflows';
import { verdictDataset } from '../datasets/verdicts';
import { COVERAGE_CHECK_STEP_ID, SEARCH_TERMS_STEP_ID } from './constants';
import {
  CoverageReviewClient,
  countRoundCalls,
  extractCoverageCheck,
} from './coverage_review_client';

const step = (fields: Partial<WorkflowStepExecutionDto> = {}): WorkflowStepExecutionDto => ({
  id: 'step-execution',
  stepId: COVERAGE_CHECK_STEP_ID,
  scopeStack: [],
  workflowRunId: 'run-id',
  workflowId: 'workflow-id',
  status: ExecutionStatus.RUNNING,
  startedAt: '2026-11-30T10:00:00Z',
  topologicalIndex: 0,
  globalExecutionIndex: 0,
  stepExecutionIndex: 0,
  ...fields,
});

const output = {
  structured_output: {
    verdict: 'prebuilt_available',
    rule_id: 'rule-id',
    rule_name: 'Rule',
    prebuilt_version: 2,
  },
  metadata: {
    usage: {
      connectorId: 'inference-id',
      inputTokens: 120,
      outputTokens: 30,
      cachedTokens: 0,
    },
  },
};

describe('extractCoverageCheck', () => {
  it('reads the result record and its provider-reported usage', () => {
    expect(extractCoverageCheck([step(), step({ output })])).toMatchObject({
      checkFailed: false,
      connectorId: 'inference-id',
      verdict: 'prebuilt_available',
      ruleId: 'rule-id',
      ruleName: 'Rule',
      prebuiltVersion: 2,
      usage: { inputTokens: 120, outputTokens: 30, cachedTokens: 0 },
    });
  });

  it('reads the candidates the search handed the check, and none without a search step', () => {
    const candidates: Array<Record<string, string | number>> = [
      { rule_id: 'r-1', name: 'First', score: 9 },
      { name: 'No id' },
      { rule_id: 'r-2', name: 'Second' },
    ];
    expect(
      extractCoverageCheck([
        step({ stepId: 'find_candidates', output: { candidates } }),
        step({ output }),
      ]).candidates
    ).toEqual([
      { ruleId: 'r-1', name: 'First' },
      { ruleId: 'r-2', name: 'Second' },
    ]);
    expect(extractCoverageCheck([step({ output })]).candidates).toBeUndefined();
  });

  it('retains zero and ignores invalid or absent token counts', () => {
    expect(
      extractCoverageCheck([
        step({
          output: {
            ...output,
            metadata: { usage: { inputTokens: -1, cachedTokens: 0 } },
          },
        }),
      ]).usage
    ).toEqual({
      inputTokens: undefined,
      outputTokens: undefined,
      cachedTokens: 0,
    });
  });

  // In the `fixed` mode the search terms step is a model call of the check too.
  it('adds the search terms step to the check usage', () => {
    expect(
      extractCoverageCheck([
        step({
          stepId: SEARCH_TERMS_STEP_ID,
          output: { content: {}, metadata: { usage: { inputTokens: 900, outputTokens: 40 } } },
        }),
        step({ output }),
      ])
    ).toMatchObject({
      connectorId: 'inference-id',
      usage: { inputTokens: 1020, outputTokens: 70, cachedTokens: 0 },
    });
  });

  it('distinguishes a review without an executed check from a check without a verdict', () => {
    expect(extractCoverageCheck([step()])).toMatchObject({
      checkFailed: true,
      runError: 'step coverage_check did not return an execution result',
    });
    const malformed = extractCoverageCheck([
      step({ error: { type: 'Error', message: 'agent returned an empty structured response' } }),
    ]);
    expect(malformed).toMatchObject({
      checkFailed: true,
      checkError: 'agent returned an empty structured response',
    });
    expect(malformed.runError).toBeUndefined();
    expect(extractCoverageCheck([step({ output: {} })])).toMatchObject({
      checkFailed: true,
      checkError: 'step coverage_check returned no verdict',
    });
  });
});

describe('countRoundCalls', () => {
  it('sums the model calls of every round', () => {
    expect(
      countRoundCalls({
        conversation_rounds: [
          { model_usage: { llm_calls: 11 } },
          { model_usage: { llm_calls: 2 } },
        ],
      })
    ).toBe(13);
  });

  it('is unknown without rounds', () => {
    expect(countRoundCalls(undefined)).toBeUndefined();
    expect(countRoundCalls({})).toBeUndefined();
  });
});

describe('CoverageReviewClient', () => {
  const esClient = {
    index: jest.fn().mockResolvedValue({}),
    delete: jest.fn().mockResolvedValue({}),
    get: jest.fn().mockResolvedValue({
      _source: { conversation_rounds: [{ model_usage: { llm_calls: 9 } }] },
    }),
  };
  const log = new ToolingLog();
  const { input } = verdictDataset[0];

  beforeEach(() => jest.clearAllMocks());

  it('deletes the investigation and the check conversation', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ workflowExecutionId: 'run-id' })
      .mockResolvedValueOnce({
        status: 'RUNNING',
        stepExecutions: [
          step({
            stepId: 'find_or_create_investigation',
            output: { investigationConversationId: 'investigation-id' },
          }),
          step({ output: { ...output, conversation_id: 'check-id' } }),
        ],
      })
      .mockResolvedValue({});
    const client = new CoverageReviewClient(fetch, esClient, log, 'inference-id');

    await expect(client.run(input)).resolves.toMatchObject({
      checkFailed: false,
      usage: { inputTokens: 120, modelCalls: 9 },
    });
    expect(esClient.get).toHaveBeenCalledWith(expect.objectContaining({ id: 'check-id' }));
    expect(fetch.mock.calls.map(([path, { method }]) => `${method} ${path}`)).toEqual([
      expect.stringMatching(/^POST .*\/run$/),
      'GET /api/workflows/executions/run-id',
      'POST /api/workflows/executions/run-id/cancel',
      'DELETE /api/agent_builder/conversations/investigation-id',
      'DELETE /api/agent_builder/conversations/check-id',
    ]);
    expect(esClient.delete).toHaveBeenCalledTimes(1);
  });

  it('retries a transient polling failure and cancels the run', async () => {
    jest.useFakeTimers();
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ workflowExecutionId: 'run-id' })
      .mockRejectedValueOnce(Object.assign(new Error('503 Unavailable'), { status: 503 }))
      .mockResolvedValueOnce({
        status: 'RUNNING',
        stepExecutions: [step({ output })],
      })
      .mockResolvedValueOnce({});
    const client = new CoverageReviewClient(fetch, esClient, log, 'inference-id');

    try {
      const run = client.run(input);
      await jest.advanceTimersByTimeAsync(500);
      await expect(run).resolves.toMatchObject({
        checkFailed: false,
        ruleId: 'rule-id',
      });
    } finally {
      jest.useRealTimers();
    }
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
      expect.stringMatching(/\/run$/),
      '/api/workflows/executions/run-id',
      '/api/workflows/executions/run-id',
      '/api/workflows/executions/run-id/cancel',
    ]);
    expect(esClient.delete).toHaveBeenCalledTimes(1);
  });

  it('records a permanent polling failure without retrying the request', async () => {
    const denied = Object.assign(new Error('403 Forbidden'), { status: 403 });
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({ workflowExecutionId: 'run-id' })
      .mockRejectedValueOnce(denied)
      .mockResolvedValueOnce({});
    const client = new CoverageReviewClient(fetch, esClient, log, 'inference-id');

    await expect(client.run(input)).resolves.toMatchObject({
      checkFailed: true,
      runError: expect.stringContaining('403 Forbidden'),
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
