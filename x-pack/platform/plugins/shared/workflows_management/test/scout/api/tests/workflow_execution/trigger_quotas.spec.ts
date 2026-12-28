/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';
import type { WorkflowsApiService } from '../../../common/apis/workflows';
import { waitForQuotaWindow } from '../../../common/utils/wait_for_quota_window';
import { spaceTest } from '../../fixtures';

const INDEX_REFRESH_TIMEOUT = 20_000;

const reportYaml = `
name: Publish daily report
enabled: true
triggers:
  - type: manual
    quota:
      key: reports
      max: 1
      window: 1d
steps:
  - name: publish
    type: console
    with:
      message: Report published
`;

const quota = () => {
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  return {
    key: 'reports',
    max: 1,
    window: '1d',
    resetsAt: reset.toISOString(),
  };
};

const exhaustQuota = async (workflowsApi: WorkflowsApiService) => {
  const { id } = await workflowsApi.create(reportYaml);
  const run = await workflowsApi.run(id, {});
  await workflowsApi.waitForStatus({ ...run, status: ExecutionStatus.COMPLETED });

  // Admission counts indexed executions, which can lag the execution status.
  await expect
    .poll(async () => (await workflowsApi.rawGetQuotas([id])).data, {
      timeout: INDEX_REFRESH_TIMEOUT,
    })
    .toStrictEqual({ [id]: [{ ...quota(), used: 1 }] });
  return id;
};

spaceTest.describe('Workflow trigger quotas', { tag: tags.deploymentAgnostic }, () => {
  spaceTest.beforeEach(waitForQuotaWindow);

  spaceTest.afterAll(async ({ apiServices }) => {
    await apiServices.workflowsApi.deleteAll();
  });

  spaceTest(
    'skips excess manual runs and excludes skipped and test runs from usage',
    async ({ apiServices }) => {
      const { workflowsApi } = apiServices;
      const { id } = await workflowsApi.create(reportYaml);
      const first = await workflowsApi.run(id, {});
      // Quotas are best effort across Kibana nodes, so start the rest once usage shows the first run.
      await expect
        .poll(async () => (await workflowsApi.rawGetQuotas([id])).data, {
          timeout: INDEX_REFRESH_TIMEOUT,
        })
        .toStrictEqual({ [id]: [{ ...quota(), used: 1 }] });
      const runs = [
        first,
        ...(await Promise.all(Array.from({ length: 3 }, () => workflowsApi.run(id, {})))),
      ];
      const executions = await Promise.all(runs.map((run) => workflowsApi.waitForTermination(run)));
      const skipped = executions.filter((run) => run?.status === ExecutionStatus.SKIPPED);
      expect(skipped).toHaveLength(3);
      expect(executions.some((run) => run?.status === ExecutionStatus.COMPLETED)).toBe(true);
      for (const execution of skipped) {
        expect(execution?.cancellationReason).toMatch(/trigger quota reached/i);
        expect(execution?.cancellationReason).toContain('reports');
        expect(execution?.stepExecutions).toHaveLength(0);
      }

      const testRun = await workflowsApi.test({ workflowId: id, inputs: {} });
      const tested = await workflowsApi.waitForTermination(testRun);
      expect(tested).toMatchObject({ status: ExecutionStatus.COMPLETED, isTestRun: true });

      await expect
        .poll(async () => (await workflowsApi.getExecutions(id)).total, {
          timeout: INDEX_REFRESH_TIMEOUT,
        })
        .toBe(runs.length + 1);
      const otherWorkflow = await workflowsApi.create(reportYaml);
      const { data } = await workflowsApi.rawGetQuotas([id, otherWorkflow.id]);
      expect(data).toStrictEqual({
        [id]: [{ ...quota(), used: 1 }],
        [otherWorkflow.id]: [{ ...quota(), used: 0 }],
      });
    }
  );

  spaceTest(
    'reports a skipped async child and fails the sync step for the same quota',
    async ({ apiServices }) => {
      const { workflowsApi } = apiServices;
      const childId = await exhaustQuota(workflowsApi);
      const parent = await workflowsApi.create(`
name: Dispatch reports
enabled: true
triggers:
  - type: manual
steps:
  - name: dispatch
    type: workflow.executeAsync
    with:
      workflow-id: ${childId}
  - name: publish
    type: workflow.execute
    with:
      workflow-id: ${childId}
`);
      const run = await workflowsApi.run(parent.id, {});
      const execution = await workflowsApi.waitForStatus({
        ...run,
        status: ExecutionStatus.FAILED,
        includeOutput: true,
        until: ({ stepExecutions }) =>
          stepExecutions.some((step) => step.stepId === 'dispatch' && step.output != null) &&
          stepExecutions.some((step) => step.stepId === 'publish' && step.error != null),
      });
      const dispatch = execution.stepExecutions.find((step) => step.stepId === 'dispatch');
      expect(dispatch).toMatchObject({
        status: ExecutionStatus.COMPLETED,
        output: { workflowId: childId, status: ExecutionStatus.SKIPPED },
      });
      const publish = execution.stepExecutions.find((step) => step.stepId === 'publish');
      expect(publish?.error?.message).toMatch(
        /Sub-workflow execution skipped: .*trigger quota reached/i
      );
    }
  );

  spaceTest(
    'accepts up to 100 workflow IDs and omits missing workflows',
    async ({ apiServices }) => {
      const { workflowsApi } = apiServices;
      const { id } = await workflowsApi.create(reportYaml);
      const ids = [...Array.from({ length: 99 }, (_, i) => `missing-${i}`), id];
      const { status, data } = await workflowsApi.rawGetQuotas(ids);
      expect(status).toBe(200);
      expect(data).toStrictEqual({ [id]: [{ ...quota(), used: 0 }] });
      expect((await workflowsApi.rawGetQuotas([...ids, 'extra'])).status).toBe(400);
      expect((await workflowsApi.rawGetQuotas([])).status).toBe(400);
    }
  );
});
