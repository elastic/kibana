/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsWorkflow } from '@kbn/workflows';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import {
  ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID,
  ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';

jest.setTimeout(120_000);

const EXECUTION_ID = 'fake_workflow_execution_id';

const sweepYaml = (): string => {
  const definition = getManagedWorkflowDefinition(ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID);
  if (!definition || !('yaml' in definition) || typeof definition.yaml !== 'string') {
    throw new Error(`Managed definition ${ALERTZERO_RULE_TUNING_WORKER_WORKFLOW_ID} has no yaml`);
  }
  return definition.yaml;
};

const revisionKey = (ruleId: string) => `,${ruleId}@1,`;

// Rows are positional, in the KEEP order of each query.
// Screen: rule uuid, total_count, fp_count, rule_revision_key.
const SCREEN_ROWS = [
  ['rule-a', 40, 30, revisionKey('rule-a')],
  ['rule-b', 25, 20, revisionKey('rule-b')],
];
// Harvest: rule uuid, fp_count, last_fp_at, alert_ids, rule_revision_key. The order differs from
// the screen's, so taking the first screen row for every rule gives the wrong totals.
const HARVEST_ROWS = [
  ['rule-b', 11, '2026-12-20T10:00:00.000Z', ['alert-b'], revisionKey('rule-b')],
  ['rule-a', 12, '2026-12-20T11:00:00.000Z', ['alert-a'], revisionKey('rule-a')],
];

/** The fixture exposes the engine mock untyped. */
const executeWorkflowMock = (fixture: WorkflowRunFixture) =>
  (fixture.workflowsExecutionEngineMock as jest.Mocked<WorkflowsExecutionEnginePluginStart>)
    .executeWorkflow;

/** Runs the shipped sweep through the real engine, with two noisy rules in the space. */
const runSweep = async (): Promise<WorkflowRunFixture> => {
  const fixture = new WorkflowRunFixture();
  Object.assign(fixture.fakeKibanaRequest, {
    headers: { authorization: 'ApiKey workflow-execution-test' },
    isFakeRequest: true,
  });
  const { coreStart } = fixture.dependencies;
  (coreStart.http.basePath.prepend as unknown as jest.Mock).mockImplementation(
    (path: string) => path
  );

  const fetch = jest.fn(async (path: string) => {
    const body = path.includes('/api/alerting/rules/_find')
      ? {
          total: 2,
          data: [
            { id: 'rule-a', revision: 1 },
            { id: 'rule-b', revision: 1 },
          ],
        }
      : { results: [] };
    return {
      request: { url: `http://localhost:5601${path}` },
      response: new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    };
  });
  (coreStart.http.selfClient as unknown as { asScoped: jest.Mock }).asScoped.mockReturnValue({
    fetch,
  });

  // The screen runs first, then the harvest.
  const { asCurrentUser } = coreStart.elasticsearch.client.asScoped(fixture.fakeKibanaRequest);
  jest
    .mocked(asCurrentUser.transport.request)
    .mockResolvedValueOnce({ columns: [], values: SCREEN_ROWS })
    .mockResolvedValueOnce({ columns: [], values: HARVEST_ROWS });

  jest
    .spyOn(WorkflowRepository.prototype, 'getWorkflow')
    .mockImplementation(
      async (id: string) =>
        ({ id, enabled: true, valid: true, definition: { steps: [] } }) as unknown as EsWorkflow
    );
  executeWorkflowMock(fixture).mockResolvedValue({ workflowExecutionId: 'child-execution' });

  await fixture.runWorkflow({ workflowYaml: sweepYaml(), inputs: {} });
  return fixture;
};

describe('Rule Tuning sweep review totals', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts each review with the alert and FP totals of its own rule', async () => {
    const fixture = await runSweep();

    const execution = fixture.workflowExecutionRepositoryMock.workflowExecutions.get(EXECUTION_ID);
    expect(execution?.status).toBe(ExecutionStatus.COMPLETED);

    const reviewInputs = executeWorkflowMock(fixture)
      .mock.calls.filter(([workflow]) => workflow.id === ALERTZERO_RULE_TUNING_REVIEW_WORKFLOW_ID)
      .map(([, context]) => context.inputs);

    expect(reviewInputs).toEqual([
      expect.objectContaining({ rule_uuid: 'rule-b', total_alert_count: 25, total_fp_count: 20 }),
      expect.objectContaining({ rule_uuid: 'rule-a', total_alert_count: 40, total_fp_count: 30 }),
    ]);
  });
});
