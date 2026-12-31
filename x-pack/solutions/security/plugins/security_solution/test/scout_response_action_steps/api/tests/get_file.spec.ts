/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';
import {
  GetEndpointFileStepId,
  getEndpointFileOutputSchema,
} from '../../../../common/workflows/step_types/endpoint/response_actions/get_file/get_file_step_common';
import {
  apiTest,
  CASE_TIMEOUT_MS,
  deleteLeftoverWorkflows,
  responseActionStepCases,
} from '../fixtures';
import { stepOf, type WorkflowExecution } from '../fixtures/workflows_client';

/** Checks the step output; on a partial case the second host is the failed one. Returns the successful host. */
const assertGetFileOutput = (
  execution: WorkflowExecution,
  stepName: string,
  { actionId, agentIds, partial }: { actionId: string; agentIds: string[]; partial: boolean }
) => {
  expect(execution.status).toBe(ExecutionStatus.COMPLETED);
  const output = getEndpointFileOutputSchema.parse(stepOf(execution, stepName).output);
  expect(output.status).toBe(partial ? 'partial' : 'success');
  expect(output.results).toHaveLength(agentIds.length);

  const [agentId, failedAgentId] = agentIds;
  const success = output.results.find(({ endpoint_id: id }) => id === agentId);
  expect(success?.status).toBe('success');
  expect(success?.files?.[0]?.path).toBe('/etc/hosts');
  expect(success?.files?.[0]?.sha256).toMatch(/^[a-f0-9]{64}$/i);
  expect(success?.download_uri).toBe(
    `/api/endpoint/action/${actionId}/file/${actionId}.${agentId}/download`
  );
  if (partial) {
    const failed = output.results.find(({ endpoint_id: id }) => id === failedAgentId);
    expect(failed?.status).toBe('failed');
    expect(failed?.download_uri).toBeUndefined();
    expect(failed?.files).toBeUndefined();
  }
  return success;
};

/** The returned download_uri must work for the run's user in the workflow's space. */
const assertDownloadable = async (
  apiClient: ApiClientFixture,
  spaceId: string,
  downloadUri: string | undefined,
  headers: Record<string, string>
) => {
  expect(downloadUri).toBeDefined();
  const download = await apiClient.get(`s/${spaceId}${downloadUri}`, { headers });
  expect(download).toHaveStatusCode(200);
};

const cases = responseActionStepCases({
  stepType: GetEndpointFileStepId,
  command: 'get-file',
  requiredWith: '      path: "/etc/hosts"',
  privileges: [
    { privilege: 'canWriteFileOperations', subFeature: 'file_operations_all' },
    { privilege: 'canReadActionsLogManagement', subFeature: 'actions_log_management_read' },
  ],
  outputSchema: getEndpointFileOutputSchema,
  extraCases: ({ start, respond, headersFor, stepYaml, STEP_NAME: stepName }) =>
    [
      { title: 'returns file metadata and an authenticated download', partial: false },
      { title: 'partial: only the successful host has a file and download', partial: true },
    ].map(({ title, partial }) => ({
      title,
      // Playwright requires the test function's first argument to be an object destructuring pattern.
      run: async ({ apiClient, requestAuth, esClient, kbnClient, config, responseActionSteps }) => {
        const fixtures = {
          apiClient,
          requestAuth,
          esClient,
          kbnClient,
          config,
          responseActionSteps,
        };
        const env = responseActionSteps;
        const headers = await headersFor(fixtures);
        const selectedHosts = env.hosts.slice(0, partial ? 2 : 1);
        const { workflows, workflowId, executionId } = await start(
          apiClient,
          env,
          headers,
          stepYaml(
            selectedHosts.map(({ agentId }) => agentId),
            '',
            title
          )
        );
        const { action_id: actionId } = await workflows.waitForDispatch(executionId, stepName);
        await respond(
          fixtures,
          actionId,
          Object.fromEntries(
            selectedHosts.map(({ agentId }, index) => [
              agentId,
              partial && index === 1 ? 'failure' : 'success',
            ])
          )
        );
        const execution = await workflows.waitForEnd(executionId);
        const success = assertGetFileOutput(execution, stepName, {
          actionId,
          agentIds: selectedHosts.map(({ agentId }) => agentId),
          partial,
        });
        if (!partial) {
          await assertDownloadable(apiClient, env.spaceId, success?.download_uri, headers);
        }
        await workflows.delete(workflowId);
      },
    })),
});

apiTest.describe('security.getEndpointFile', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.setTimeout(CASE_TIMEOUT_MS);

  apiTest.afterEach(async () => {
    await deleteLeftoverWorkflows();
  });

  for (const { title, run } of cases) {
    apiTest(title, run);
  }
});
