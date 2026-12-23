/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The assertions live in `run` callbacks that step_suite.ts executes inside its own test blocks.
/* oxlint-disable playwright/no-standalone-expect */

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
import { stepOf } from '../fixtures/workflows_client';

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
        expect(execution.status).toBe(ExecutionStatus.COMPLETED);
        const output = getEndpointFileOutputSchema.parse(stepOf(execution, stepName).output);
        expect(output.status).toBe(partial ? 'partial' : 'success');
        expect(output.results).toHaveLength(partial ? 2 : 1);

        const [{ agentId }, secondHost] = selectedHosts;
        const success = output.results.find(({ endpoint_id }) => endpoint_id === agentId);
        expect(success?.status).toBe('success');
        expect(success?.files?.[0]?.path).toBe('/etc/hosts');
        expect(success?.files?.[0]?.sha256?.length).toBeGreaterThan(0);
        expect(success?.download_uri).toBe(
          `/api/endpoint/action/${actionId}/file/${actionId}.${agentId}/download`
        );

        if (partial) {
          const failed = output.results.find(
            ({ endpoint_id }) => endpoint_id === secondHost.agentId
          );
          expect(failed?.status).toBe('failed');
          expect(failed?.download_uri).toBeUndefined();
          expect(failed?.files).toBeUndefined();
        } else {
          const download = await apiClient.get(`s/${env.spaceId}${success?.download_uri}`, {
            headers,
          });
          expect(download).toHaveStatusCode(200);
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
