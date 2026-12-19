/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';
import {
  GetRunningProcessesStepId,
  getRunningProcessesOutputSchema,
} from '../../../../common/workflows/step_types/endpoint/response_actions/get_running_processes/get_running_processes_step_common';
import {
  apiTest,
  CASE_TIMEOUT_MS,
  deleteLeftoverWorkflows,
  responseActionStepCases,
} from '../fixtures';
import { stepOf, type WorkflowExecution } from '../fixtures/workflows_client';

/** Checks the step output for every selected host; on a partial case the second host is the failed one. */
const assertProcessListOutput = (
  execution: WorkflowExecution,
  stepName: string,
  {
    agentIds,
    hosts,
    limit,
    partial,
  }: { agentIds: string[]; hosts: number; limit: number; partial: boolean }
) => {
  expect(execution.status).toBe(ExecutionStatus.COMPLETED);
  const output = getRunningProcessesOutputSchema.parse(stepOf(execution, stepName).output);
  expect(output.status).toBe(partial ? 'partial' : 'success');
  expect(output.results).toHaveLength(hosts);
  for (const [index, agentId] of agentIds.entries()) {
    const result = output.results.find(({ endpoint_id: id }) => id === agentId);
    expect(result).toBeDefined();
    if (partial && index === 1) {
      expect(result?.status).toBe('failed');
      expect(result?.process_count).toBeUndefined();
      expect(result?.processes).toBeUndefined();
    } else {
      expect(result?.status).toBe('success');
      expect(result?.process_count).toBe(100);
      expect(result?.processes).toHaveLength(limit);
      expect(result?.processes_truncated).toBeUndefined();
      for (const process of result?.processes ?? []) {
        expect(typeof process.pid).toBe('string');
        expect(process.pid.length).toBeGreaterThan(0);
      }
    }
  }
};

const cases = responseActionStepCases({
  stepType: GetRunningProcessesStepId,
  command: 'running-processes',
  privileges: [
    { privilege: 'canGetRunningProcesses', subFeature: 'process_operations_all' },
    { privilege: 'canReadActionsLogManagement', subFeature: 'actions_log_management_read' },
  ],
  outputSchema: getRunningProcessesOutputSchema,
  extraCases: ({ start, respond, headersFor, stepYaml, STEP_NAME: stepName }) =>
    [
      {
        title: 'max_processes caps the list',
        extra: '      max_processes: 10',
        hosts: 2,
        limit: 10,
        partial: false,
      },
      {
        title: 'default max_processes returns every entry when the host reports 100',
        extra: '',
        hosts: 1,
        limit: 100,
        partial: false,
      },
      {
        title: 'partial: one host fails while another succeeds',
        extra: '',
        hosts: 2,
        limit: 100,
        partial: true,
      },
    ].map(({ title, extra, hosts, limit, partial }) => ({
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
        const selectedHosts = env.hosts.slice(0, hosts);
        const { workflows, workflowId, executionId } = await start(
          apiClient,
          env,
          await headersFor(fixtures),
          stepYaml(
            selectedHosts.map(({ agentId }) => agentId),
            extra,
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
        assertProcessListOutput(execution, stepName, {
          agentIds: selectedHosts.map(({ agentId }) => agentId),
          hosts,
          limit,
          partial,
        });
        await workflows.delete(workflowId);
      },
    })),
});

apiTest.describe('security.getRunningProcesses', { tag: ['@local-stateful-classic'] }, () => {
  apiTest.setTimeout(CASE_TIMEOUT_MS);

  apiTest.afterEach(async () => {
    await deleteLeftoverWorkflows();
  });

  for (const { title, run } of cases) {
    apiTest(title, run);
  }
});
