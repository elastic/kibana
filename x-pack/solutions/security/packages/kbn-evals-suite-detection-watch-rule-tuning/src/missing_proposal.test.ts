/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createAgentExecutionError } from '@kbn/agent-builder-common/base/errors';
import { AgentExecutionErrorCode } from '@kbn/agent-builder-common/agents';
import type { HttpHandler } from '@kbn/core/public';
import { ExecutionStatus, type WorkflowExecutionDto } from '@kbn/workflows';
import {
  createContextLengthExceededError,
  createTokenLimitReachedError,
  createToolValidationError,
} from '@kbn/inference-plugin/common/chat_complete/errors';
import { DIAGNOSE_STEP_ID } from './constants';
import {
  classifyMissingProposal,
  runRuleTuningWorkflow,
  type RuleTuningVerdict,
} from './workflow_task';
import {
  changeTypeAccuracy,
  changeTypeAccuracyDefensible,
  changeTypeAccuracyUncontested,
  validProposal,
} from './evaluators';
import { createTuningQualityJudge } from './judge';
import { assertRunMeasured, measureExample, type FixtureVerdict } from './run_measured';

jest.mock('./worker_identity', () => ({
  bindRuleTuningWorker: jest.fn(async () => ({ workflowId: 'bound', enabledByBind: false })),
}));

const log = { info: jest.fn(), debug: jest.fn(), warning: jest.fn(), error: jest.fn() } as never;

/** A stack whose one review settles with the given status and step rows. */
const stack = (status: string, stepExecutions: unknown[], error?: unknown) =>
  jest.fn(async (path: string, options: { method: string; query: { statuses: string[] } }) => {
    if (options.method === 'POST') return { workflowExecutionId: 'dispatcher' };
    if (path.endsWith('/executions/dispatcher')) {
      const { WORKER_DISPATCH_STEP_ID } = jest.requireActual('./constants');
      return {
        status: 'completed',
        stepExecutions: [{ stepId: WORKER_DISPATCH_STEP_ID, output: { executionId: 'sweep' } }],
      };
    }
    if (path.endsWith('/executions/sweep')) return { status: 'completed', stepExecutions: [] };
    if (path.endsWith('/executions/review-1'))
      return { id: 'review-1', status, stepExecutions, error };
    return options.query.statuses.includes(status)
      ? { results: [{ id: 'review-1', status, startedAt: new Date().toISOString() }] }
      : { results: [] };
  }) as unknown as HttpHandler;

const fetchRule = { stepId: 'fetch_rule', stepType: 'kibana.request', status: 'completed' };
const diagnose = (status: string, type?: string, message?: string) => ({
  stepId: 'diagnose_rule',
  stepType: 'ai.agent',
  status,
  ...(type ? { error: { type, message } } : {}),
});
const failedWith = (message: string) => [fetchRule, diagnose('failed', 'Error', message)];
const timeout = 'Step execution exceeded the configured timeout of 10m.';

const args = (output: unknown) =>
  ({
    input: { fixtureId: 'f' },
    output,
    expected: { change_type: 'query' },
    metadata: {},
  }) as never;

const judge = createTuningQualityJudge({
  onFailure: jest.fn(),
  createBase: () => ({
    name: 'criteria',
    kind: 'LLM',
    direction: 'maximize',
    evaluate: async () => ({ score: 1 }),
  }),
  evidenceFor: () => ({}),
});

const run = (status: string, steps: unknown[], error?: unknown) =>
  runRuleTuningWorkflow({ fetch: stack(status, steps, error), log, pollIntervalMs: 1 });

const scores = async (verdict: RuleTuningVerdict) =>
  Promise.all(
    [changeTypeAccuracy, changeTypeAccuracyDefensible, validProposal, judge].map(
      async (evaluator) => (await evaluator.evaluate(args(verdict))).score
    )
  );

describe('a review without a diagnosis', () => {
  it.each([
    [
      'a diagnose step timeout',
      'failed',
      [fetchRule, diagnose('failed', 'TimeoutError', timeout)],
      timeout,
    ],
    [
      'an empty structured response',
      'failed',
      failedWith('agent returned an empty structured response'),
      'empty structured response',
    ],
    [
      'an exhausted cycle budget',
      'failed',
      failedWith('Agent exceeded its cycle budget of 5 without producing a final answer.'),
      'cycle budget',
    ],
    [
      'a tool call the model got wrong',
      'failed',
      failedWith('Tool "x" called but was not available'),
      'not available',
    ],
    [
      'a completed step with no change_type',
      'completed',
      [fetchRule, { ...diagnose('completed'), output: { message: 'no idea' } }],
      'diagnose_rule completed',
    ],
  ])('scores 0 for %s', async (_name, status, steps, cause) => {
    const verdict = await run(status, steps);
    expect(verdict.missingProposal).toContain(cause);
    expect(verdict.unmeasured).toBeUndefined();
    expect(await scores(verdict)).toEqual([0, 0, 0, 0]);
  });

  it.each([
    [
      'a refused connection',
      'failed',
      failedWith('Error executing agent: connect ECONNREFUSED 127.0.0.1:443'),
      'ECONNREFUSED',
    ],
    [
      'a connector 503',
      'failed',
      failedWith('Status code: 503. Message: Service Unavailable'),
      '503',
    ],
    ['an aborted request', 'failed', failedWith('ai.agent step aborted'), 'ai.agent step aborted'],
    [
      'a failure before diagnosis',
      'failed',
      [
        {
          stepId: 'fetch_rule',
          stepType: 'kibana.request',
          status: 'failed',
          error: { type: 'KibanaApiCallError', message: 'HTTP 503: Service Unavailable' },
        },
      ],
      'failed before diagnosis',
    ],
    ['a cancelled review with no steps', 'cancelled', [], 'the review was cancelled'],
    ['a skipped review', 'skipped', [], 'the review was skipped'],
    ['a closed gate', 'completed', [fetchRule], 'did not run'],
    [
      'a workflow timeout',
      'timed_out',
      [fetchRule, diagnose('failed', 'TimeoutError', 'Failed due to workflow timeout')],
      'Failed due to workflow timeout',
    ],
  ])('leaves %s unmeasured', async (_name, status, steps, cause) => {
    const verdict = await run(status, steps);
    expect(verdict.unmeasured).toContain(cause);
    expect(verdict.unmeasured).not.toContain('likely failed the diagnose gate');
    expect(verdict.missingProposal).toBeUndefined();
    expect(await scores(verdict)).toEqual([null, null, null, null]);
  });

  it('leaves a completed step whose output was not stored unmeasured', async () => {
    const verdict = await run('failed', [fetchRule, diagnose('completed')], {
      type: 'ExecutionIoPersistError',
      message: 'Failed to store step input or output',
      details: { cause: { status: 429 } },
    });
    expect(verdict.unmeasured).toContain(
      'ExecutionIoPersistError: Failed to store step input or output'
    );
    expect(verdict.missingProposal).toBeUndefined();
    expect(await scores(verdict)).toEqual([null, null, null, null]);
  });

  it('redacts the execution error of a step without output', async () => {
    const verdict = await run('failed', [fetchRule, diagnose('completed')], {
      type: 'Error',
      message: 'write failed api_key=hunter2',
    });
    expect(verdict.unmeasured).toContain('write failed');
    expect(verdict.unmeasured).not.toContain('hunter2');
  });

  it.each([
    ['the output token limit', createTokenLimitReachedError().message, 'Token limit reached'],
    [
      'a malformed function call',
      createToolValidationError('MALFORMED_FUNCTION_CALL - print(', { toolCalls: [] }).message,
      'MALFORMED_FUNCTION_CALL',
    ],
    [
      'an unexpected tool call',
      createToolValidationError('UNEXPECTED_TOOL_CALL', { toolCalls: [] }).message,
      'UNEXPECTED_TOOL_CALL',
    ],
    // Thrown as plain errors by the LangChain chat model, so there is no constructor to import.
    ['no tool call', 'No tool calls found in the response.', 'No tool calls found'],
    ['a wrong tool name', 'No tool call found with name respond.', 'name respond'],
    [
      'an exceeded context window',
      createAgentExecutionError(
        createContextLengthExceededError({ message: 'prompt is 210000 tokens' }).message,
        AgentExecutionErrorCode.contextLengthExceeded,
        {}
      ).message,
      "the model's maximum context length was exceeded",
    ],
    [
      'a context window with nothing left to compact',
      'Context length exceeded and no history is left to compact',
      "the model's maximum context length was exceeded",
    ],
    [
      'a wrapped agent error',
      `Error executing agent: ${createTokenLimitReachedError().message}`,
      'Token limit reached',
    ],
  ])('scores 0 for %s', async (_name, message, cause) => {
    const verdict = await run('failed', failedWith(message));
    expect(verdict.missingProposal).toContain(cause);
    expect(await scores(verdict)).toEqual([0, 0, 0, 0]);
  });

  it.each([
    ['a token rate limit', 'Status code: 429. Message: tokens per minute limit reached'],
    ['a rate limit without a status', 'Rate limit: token limit reached, retry in 20s'],
    [
      'throttling reported as a context error',
      createContextLengthExceededError({
        message: 'ThrottlingException: Too many tokens, please wait before trying again.',
      }).message,
    ],
    ['an exhausted quota', 'You exceeded your current quota, please check your plan'],
    ['a refused credential', 'Status code: 401. Message: Unauthorized'],
    ['a reset connection', 'Error executing agent: read ECONNRESET'],
    ['a server error', 'Status code: 500. Message: Internal Server Error'],
    ['a missing connector', 'No connector found for id x'],
  ])('leaves %s unmeasured', async (_name, message) => {
    const verdict = await run('failed', failedWith(message));
    expect(verdict.missingProposal).toBeUndefined();
    expect(await scores(verdict)).toEqual([null, null, null, null]);
  });

  it('keeps the cause in every score explanation', async () => {
    const verdict = await run('failed', [fetchRule, diagnose('failed', 'TimeoutError', timeout)]);
    for (const evaluator of [
      changeTypeAccuracy,
      changeTypeAccuracyUncontested,
      changeTypeAccuracyDefensible,
      validProposal,
      judge,
    ]) {
      const { explanation } = await evaluator.evaluate(args(verdict));
      expect(explanation).toContain(timeout);
    }
  });

  it('keeps credentials out of the cause', async () => {
    const verdict = await run(
      'failed',
      failedWith(
        '401 Authorization: Bearer abc.def-123 api_key=hunter2 https://user:pw@host.test/v1'
      )
    );
    expect(verdict.unmeasured).toContain('401');
    for (const secret of ['abc.def-123', 'hunter2', 'user:pw']) {
      expect(verdict.unmeasured).not.toContain(secret);
    }
  });

  it('keeps credentials out of the cause of a scored 0', async () => {
    const verdict = await run(
      'failed',
      failedWith(
        'Tool call arguments for x were invalid: Authorization: Bearer abc.def-123 api_key=hunter2 https://user:pw@host.test/v1'
      )
    );
    expect(verdict.missingProposal).toContain('Tool call arguments');
    for (const evaluator of [changeTypeAccuracy, validProposal, judge]) {
      const { score, explanation } = await evaluator.evaluate(args(verdict));
      expect(score).toBe(0);
      for (const secret of ['abc.def-123', 'hunter2', 'user:pw']) {
        expect(explanation).not.toContain(secret);
      }
    }
  });

  it.each([
    ['prompt is too long: 210000 tokens > 200000 maximum'],
    ['input length and max_tokens exceed context limit: 199000 + 8000 > 200000'],
  ])('scores 0 for the context-length text %p', async (message) => {
    const verdict = await run('failed', failedWith(message));
    expect(verdict.missingProposal).toContain('maximum context length was exceeded');
    expect(await scores(verdict)).toEqual([0, 0, 0, 0]);
  });

  it.each([
    ['Tool call arguments for x were invalid: 429 Too Many Requests'],
    ['No tool calls found in the response: you exceeded your current quota'],
    ['agent returned an empty response: request was throttled'],
  ])('leaves %p unmeasured, because the call was throttled', async (message) => {
    const verdict = await run('failed', failedWith(message));
    expect(verdict.missingProposal).toBeUndefined();
    expect(await scores(verdict)).toEqual([null, null, null, null]);
  });

  it('records the remaining examples after an unmeasured one, then fails the run', async () => {
    const verdicts: FixtureVerdict[] = [];
    await measureExample({
      fixtureId: 'fp-a',
      verdicts,
      log,
      run: async () => {
        throw new Error('harvest failed');
      },
    });
    await measureExample({
      fixtureId: 'fp-b',
      verdicts,
      log,
      run: async () => ({ executionId: 'r', executionStatus: 'completed' as never }),
    });

    expect(verdicts.map(({ fixtureId }) => fixtureId)).toEqual(['fp-a', 'fp-b']);
    expect(() => assertRunMeasured(verdicts)).toThrow(
      /1 of 2 run\(s\) unmeasured[\s\S]*fp-a: harvest failed/
    );
  });

  it('fails the run when no example produced a diagnosis', () => {
    expect(() =>
      assertRunMeasured([
        { fixtureId: 'a', missingProposal: 'x' },
        { fixtureId: 'b', unmeasured: 'y' },
      ])
    ).toThrow(/1 scored 0 for a model failure, 1 unmeasured[\s\S]*b: y/);
    expect(() => assertRunMeasured([{ fixtureId: 'a', missingProposal: 'x' }])).toThrow(
      /No diagnosis in 1 run\(s\): 1 scored 0 for a model failure, 0 unmeasured/
    );
    expect(() => assertRunMeasured([])).toThrow(/0 scored 0[^.]*, 0 unmeasured/);
    expect(() =>
      assertRunMeasured([{ fixtureId: 'a', missingProposal: 'x' }, { fixtureId: 'b' }])
    ).not.toThrow();
  });
});

describe('model errors that quote throttling words', () => {
  const kindOf = (message: string) =>
    classifyMissingProposal({
      status: ExecutionStatus.FAILED,
      stepExecutions: [
        {
          stepId: DIAGNOSE_STEP_ID,
          stepType: 'ai.agent',
          status: ExecutionStatus.FAILED,
          error: { type: 'Error', message },
        },
      ],
    } as unknown as WorkflowExecutionDto).kind;

  it.each([
    'Failed parsing arguments for structured_output: {"reasoning":"quota checks per minute"}',
    'MALFORMED_FUNCTION_CALL: print(rate limit)',
    'UNEXPECTED_TOOL_CALL: quota_check',
  ])('scores %s against the model', (message) => {
    expect(kindOf(message)).toBe('model');
  });

  it.each([
    '429 Too Many Requests',
    'agent returned an empty response: request was throttled',
    'Token limit reached. Token limit is 1000 per minute, rate limit exceeded',
  ])('leaves %s unmeasured', (message) => {
    expect(kindOf(message)).toBe('unmeasured');
  });
});
