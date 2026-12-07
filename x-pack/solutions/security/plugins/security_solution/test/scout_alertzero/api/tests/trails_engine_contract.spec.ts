/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout-security/api';
import {
  apiTest,
  deleteSpaceRuns,
  enableAlertZeroInSpace,
  EXECUTIONS_INDEX,
  readWorkflowUid,
  runCleanupSteps,
  runWorkflow,
  STEP_EXECUTIONS_INDEX,
  waitForExecution,
  withHuntHeaders,
} from '../fixtures';

const RUN = Date.now();
const SPACE = `trails-engine-${RUN}`;
const WORKFLOW_API_HEADERS = { 'elastic-api-version': '2023-10-31' };

// The classification a child workflow hands back, in the shape the batch's `classify_alerts` step
// has. The parent runs it with `workflow.execute`, as the batch does.
const CLASSIFY_OUTPUT_YAML = `      verdicts: []
      missing_alert_ids: []
      false_positive_count: 0`;

/**
 * What the trail readers rely on a real run of the workflow engine to write. The trail routes
 * read these documents, so a change in how the engine records an execution, a step or a child run
 * fails here, on real runs, instead of making every trail read nothing. The route specs seed
 * documents of the same shape by hand, because a real triage batch needs a model.
 */
apiTest.describe(
  'AlertZero trails - workflow engine contract',
  // Local stack only, like the resolved-trail suite: it relies on the plugins this config set
  // turns on and reads the engine's system indexes directly.
  { tag: ['@local-stateful-classic'] },
  () => {
    const workflowIds: string[] = [];

    apiTest.beforeAll(async ({ apiServices, samlAuth, apiClient }) => {
      await apiServices.spaces.create({ id: SPACE, name: SPACE });
      await apiServices.spaces.setSolutionView({ id: SPACE, solution: 'security' });
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      await enableAlertZeroInSpace({
        apiClient,
        headers: withHuntHeaders(cookieHeader),
        spaceId: SPACE,
      });
    });

    apiTest.afterAll(async ({ apiServices, kbnClient, esClient }) => {
      await runCleanupSteps([
        ...workflowIds.map((id) => ({
          name: `delete workflow ${id}`,
          run: () =>
            kbnClient.request({
              method: 'DELETE',
              path: `/s/${SPACE}/api/workflows/workflow/${id}`,
              ignoreErrors: [404],
            }),
        })),
        { name: 'delete the runs of the space', run: () => deleteSpaceRuns(esClient, SPACE) },
        { name: `delete space ${SPACE}`, run: () => apiServices.spaces.delete(SPACE) },
      ]);
    });

    apiTest(
      'a child run records its parent, and the step that ran it carries the child output',
      async ({ kbnClient, samlAuth, apiClient, esClient }) => {
        const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
        const headers = { ...withHuntHeaders(cookieHeader), ...WORKFLOW_API_HEADERS };
        const suffix = randomUUID().slice(0, 8);

        const child = await kbnClient.request<{ id: string }>({
          method: 'POST',
          path: `/s/${SPACE}/api/workflows/workflow`,
          body: {
            yaml: `name: trails contract child ${suffix}
enabled: true
triggers:
  - type: manual
steps:
  - name: classify_alerts
    type: data.set
    with:
${CLASSIFY_OUTPUT_YAML}
`,
          },
        });
        workflowIds.push(child.data.id);
        const parent = await kbnClient.request<{ id: string }>({
          method: 'POST',
          path: `/s/${SPACE}/api/workflows/workflow`,
          body: {
            yaml: `name: trails contract parent ${suffix}
enabled: true
triggers:
  - type: manual
steps:
  - name: run_child
    type: workflow.execute
    with:
      workflow-id: ${child.data.id}
      inputs: {}
`,
          },
        });
        workflowIds.push(parent.data.id);

        const parentExecutionId = await runWorkflow(apiClient, headers, parent.data.id, {}, SPACE);
        const parentRun = await waitForExecution(
          apiClient,
          headers,
          parentExecutionId,
          60000,
          SPACE
        );
        expect(parentRun.status).toBe('completed');

        // The parent's step names the child run it started.
        const startedChildId = parentRun.stepExecutions.find(({ stepId }) => stepId === 'run_child')
          ?.state?.executionId;
        expect(typeof startedChildId).toBe('string');
        const childExecutionId = String(startedChildId);
        const childRun = await waitForExecution(apiClient, headers, childExecutionId, 60000, SPACE);

        // The child's context names its parent: how a review run is tied to the run that created it.
        expect(childRun.status).toBe('completed');
        expect(childRun.context).toMatchObject({
          parentWorkflowId: parent.data.id,
          parentWorkflowExecutionId: parentExecutionId,
        });

        // A `workflow.execute` step carries the child's output, which is what the trail reads as
        // the output of the batch's `classify_alerts` step.
        const runChildStep = parentRun.stepExecutions.find(({ stepId }) => stepId === 'run_child');
        expect(runChildStep?.output).toStrictEqual({
          verdicts: [],
          missing_alert_ids: [],
          false_positive_count: 0,
        });

        // The execution document, with the fields the trail searches on and reads.
        await esClient.indices.refresh({ index: [EXECUTIONS_INDEX, STEP_EXECUTIONS_INDEX] });
        const workflowUid = await readWorkflowUid({
          apiClient,
          headers,
          spaceId: SPACE,
          workflowId: child.data.id,
        });
        const executions = await esClient.search<Record<string, unknown>>({
          index: EXECUTIONS_INDEX,
          query: { ids: { values: [childExecutionId] } },
        });
        expect(executions.hits.hits).toHaveLength(1);
        expect(executions.hits.hits[0]._source).toMatchObject({
          id: childExecutionId,
          spaceId: SPACE,
          workflowId: child.data.id,
          workflowUid,
          status: 'completed',
          context: {
            parentWorkflowId: parent.data.id,
            parentWorkflowExecutionId: parentExecutionId,
          },
        });
        // A trail shows the start time and the duration of a run.
        const { startedAt, duration } = executions.hits.hits[0]._source ?? {};
        expect(Number.isNaN(Date.parse(String(startedAt)))).toBe(false);
        expect(typeof duration).toBe('number');

        // The step document: found by the run it belongs to and the step id, under the workflow's
        // uid (the management client reads a workflow's step documents by it), with its output.
        const steps = await esClient.search<Record<string, unknown>>({
          index: STEP_EXECUTIONS_INDEX,
          query: {
            bool: {
              must: [
                { term: { workflowRunId: childExecutionId } },
                { term: { stepId: 'classify_alerts' } },
              ],
            },
          },
        });
        expect(steps.hits.hits).toHaveLength(1);
        expect(steps.hits.hits[0]._source).toMatchObject({
          stepId: 'classify_alerts',
          workflowRunId: childExecutionId,
          workflowId: child.data.id,
          workflowUid,
          spaceId: SPACE,
          output: { verdicts: [], missing_alert_ids: [], false_positive_count: 0 },
        });
      }
    );
  }
);
