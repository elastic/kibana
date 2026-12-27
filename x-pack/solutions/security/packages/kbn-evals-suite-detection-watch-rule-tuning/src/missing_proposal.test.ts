/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { runRuleTuningWorkflow } from './workflow_task';
import { changeTypeAccuracy, validProposal } from './evaluators';
import { assertRunMeasured } from './run_measured';

jest.mock('./worker_identity', () => ({
  bindRuleTuningWorker: jest.fn(async () => ({ workflowId: 'bound', enabledByBind: false })),
}));

const log = { info: jest.fn(), debug: jest.fn(), warning: jest.fn(), error: jest.fn() } as never;

/** A stack whose review completes through the diagnose fallback, with no structured output. */
const fetch = jest.fn(
  async (path: string, options: { method: string; query: { statuses: string[] } }) => {
    if (options.method === 'POST') return { workflowExecutionId: 'dispatcher' };
    if (path.endsWith('/executions/dispatcher')) {
      const { WORKER_DISPATCH_STEP_ID } = jest.requireActual('./constants');
      return {
        status: 'completed',
        stepExecutions: [{ stepId: WORKER_DISPATCH_STEP_ID, output: { executionId: 'sweep' } }],
      };
    }
    if (path.endsWith('/executions/sweep')) return { status: 'completed', stepExecutions: [] };
    if (path.endsWith('/executions/review-1')) {
      return {
        id: 'review-1',
        status: 'completed',
        stepExecutions: [{ stepId: 'diagnose_rule', stepType: 'ai.agent', status: 'failed' }],
      };
    }
    const { statuses } = options.query;
    return statuses.includes('completed')
      ? { results: [{ id: 'review-1', status: 'completed', startedAt: new Date().toISOString() }] }
      : { results: [] };
  }
) as unknown as HttpHandler;

describe('a review without a diagnosis', () => {
  it('is returned as a scored failure instead of aborting the run', async () => {
    const verdict = await runRuleTuningWorkflow({ fetch, log, pollIntervalMs: 1 });
    expect(verdict.missingProposal).toContain('no diagnose proposal');
    expect(verdict.change_type).toBeUndefined();
    const args = { output: verdict, expected: { change_type: 'query' }, metadata: {} } as never;
    expect((await changeTypeAccuracy.evaluate(args)).score).toBe(0);
    expect((await validProposal.evaluate(args)).score).toBe(0);
  });

  it('fails the run when no example produced a diagnosis', () => {
    expect(() => assertRunMeasured([{ missingProposal: 'a' }, { missingProposal: 'b' }])).toThrow(
      /nothing was measured/
    );
    expect(() => assertRunMeasured([])).toThrow(/nothing was measured/);
    expect(() => assertRunMeasured([{ missingProposal: 'a' }, {}])).not.toThrow();
  });
});
