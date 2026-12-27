/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { runRuleTuningWorkflow, type RuleTuningVerdict } from './workflow_task';
import { changeTypeAccuracy, changeTypeAccuracyDefensible, validProposal } from './evaluators';
import { createTuningQualityJudge } from './judge';
import { assertRunMeasured, measureExample, type FixtureVerdict } from './run_measured';

jest.mock('./worker_identity', () => ({
  bindRuleTuningWorker: jest.fn(async () => ({ workflowId: 'bound', enabledByBind: false })),
}));

const log = { info: jest.fn(), debug: jest.fn(), warning: jest.fn(), error: jest.fn() } as never;

/** A stack whose one review settles with the given status and step rows. */
const stack = (status: string, stepExecutions: unknown[]) =>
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
    if (path.endsWith('/executions/review-1')) return { id: 'review-1', status, stepExecutions };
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
  base: {
    name: 'criteria',
    kind: 'LLM',
    direction: 'maximize',
    evaluate: async () => ({ score: 1 }),
  },
  evidenceFor: () => ({}),
});

const run = (status: string, steps: unknown[]) =>
  runRuleTuningWorkflow({ fetch: stack(status, steps), log, pollIntervalMs: 1 });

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
      [fetchRule, diagnose('completed')],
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
    ).toThrow(/nothing was measured[\s\S]*b: y/);
    expect(() => assertRunMeasured([])).toThrow(/nothing was measured/);
    expect(() =>
      assertRunMeasured([{ fixtureId: 'a', missingProposal: 'x' }, { fixtureId: 'b' }])
    ).not.toThrow();
  });
});
