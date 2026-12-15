/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ExecutionStatus } from '@kbn/workflows/types/latest';

const TERMINAL: string[] = [
  ExecutionStatus.COMPLETED,
  ExecutionStatus.FAILED,
  ExecutionStatus.CANCELLED,
  ExecutionStatus.TIMED_OUT,
  ExecutionStatus.SKIPPED,
];
const DELETE_CONFLICT_ATTEMPTS = 6;
const DELETE_CONFLICT_DELAY_MS = 2000;
const POLL_INTERVAL_MS = 2000;

export interface StepExecutionError {
  type: string;
  message: string;
  details?: { code?: string; privilege?: string; status?: number };
}

export interface StepExecution {
  /** The step execution id, needed to resume a `waitForApproval` step. */
  id: string;
  stepId: string;
  status: string;
  error?: StepExecutionError;
  output?: Record<string, unknown>;
  state?: {
    __durableStepState?: {
      customState?: { action_id: string };
    };
  };
}

export interface WorkflowExecution {
  id: string;
  status: string;
  error?: StepExecutionError;
  stepExecutions: StepExecution[];
}

export interface CreatedWorkflow {
  id: string;
  valid: boolean;
}

const manualWorkflowYaml = (name: string, stepsYaml: string) =>
  `name: ${name}\nenabled: true\ntriggers:\n  - type: manual\nsteps:\n${stepsYaml}`;

/** Workflows created and not yet deleted, so a failed case still gets them removed. */
const pendingDeletions = new Map<string, () => Promise<unknown>>();

/** Action ids the steps dispatched, for removing their documents in the worker teardown. */
const dispatchedActionIds = new Set<string>();

/** The action ids dispatched since the last call. */
export const takeDispatchedActionIds = (): string[] => {
  const ids = [...dispatchedActionIds];
  dispatchedActionIds.clear();

  return ids;
};

/** Deletes every workflow a case created and did not delete, e.g. because an assertion threw. */
export const deleteLeftoverWorkflows = async (): Promise<void> => {
  const deletions = [...pendingDeletions.values()];
  pendingDeletions.clear();
  await Promise.all(deletions.map((remove) => remove().catch(() => undefined)));
};

/** Creates, runs and resumes workflows in the required space using the caller's credentials. */
export const workflowsClient = (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  spaceId: string
) => {
  const allHeaders = { 'kbn-xsrf': 'true', ...headers };
  const api = (path: string) => `s/${spaceId}/api/workflows${path}`;
  // Without `force` the delete is soft: the workflow stays and its id is not reusable.
  // A force delete answers 409 while the engine is still finishing its writes for a run that just
  // reached a terminal status, so retry briefly.
  const remove = async (workflowId: string) => {
    for (let attempt = 1; ; attempt++) {
      const response = await apiClient.delete(
        api(`/workflow/${workflowId}?force=true&acknowledgeAclLoss=true`),
        { headers: allHeaders, responseType: 'json' }
      );
      if (response.statusCode < 300 || response.statusCode === 404) return;
      if (response.statusCode !== 409 || attempt >= DELETE_CONFLICT_ATTEMPTS) {
        throw new Error(
          `Deleting workflow ${workflowId} failed with ${response.statusCode}: ${JSON.stringify(
            response.body
          )}`
        );
      }

      await new Promise((resolve) => setTimeout(resolve, DELETE_CONFLICT_DELAY_MS));
    }
  };

  const getExecution = async (executionId: string): Promise<WorkflowExecution> => {
    const response = await apiClient.get(api(`/executions/${executionId}?includeOutput=true`), {
      headers: allHeaders,
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);

    return response.body as WorkflowExecution;
  };

  const waitFor = async (
    executionId: string,
    done: (execution: WorkflowExecution) => boolean,
    timeoutMs: number
  ): Promise<WorkflowExecution> => {
    const deadline = Date.now() + timeoutMs;
    let execution = await getExecution(executionId);
    while (!done(execution)) {
      if (Date.now() > deadline) {
        throw new Error(`Execution ${executionId} still ${execution.status} after ${timeoutMs}ms`);
      }

      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      execution = await getExecution(executionId);
    }

    return execution;
  };

  const save = async (name: string, stepsYaml: string): Promise<CreatedWorkflow> => {
    const response = await apiClient.post(api(''), {
      headers: allHeaders,
      body: { workflows: [{ yaml: manualWorkflowYaml(name, stepsYaml) }] },
      responseType: 'json',
    });
    expect(response).toHaveStatusCode(200);
    // Bulk create can save invalid workflows, which also need cleanup.
    const created: CreatedWorkflow[] = response.body.created ?? [];
    created.forEach(({ id }) => pendingDeletions.set(id, () => remove(id)));
    expect(created).toHaveLength(1);

    return created[0];
  };

  return {
    create: async (name: string, stepsYaml: string): Promise<string> => {
      const created = await save(name, stepsYaml);
      expect(created.valid).toBe(true);

      return created.id;
    },

    save,

    delete: async (workflowId: string) => {
      // Forgotten only once the delete worked, so a failed one is retried by the cleanup hook.
      await remove(workflowId);
      pendingDeletions.delete(workflowId);
    },

    run: async (workflowId: string): Promise<string> => {
      const response = await apiClient.post(api(`/workflow/${workflowId}/run`), {
        headers: allHeaders,
        body: { inputs: {} },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);

      return response.body.workflowExecutionId as string;
    },

    /** Waits until the step has dispatched and returns its action id. */
    waitForDispatch: async (
      executionId: string,
      stepId: string,
      timeoutMs = 60_000
    ): Promise<{ action_id: string }> => {
      const customStateOf = (execution: WorkflowExecution) =>
        execution.stepExecutions.find((step) => step.stepId === stepId)?.state?.__durableStepState
          ?.customState;
      const execution = await waitFor(
        executionId,
        (current) => TERMINAL.includes(current.status) || !!customStateOf(current),
        timeoutMs
      );
      const state = customStateOf(execution);
      if (!state) {
        throw new Error(
          `Step ${stepId} did not dispatch: ${execution.status} ${JSON.stringify(execution.error)}`
        );
      }

      dispatchedActionIds.add(state.action_id);

      return state;
    },

    waitForStatus: (executionId: string, status: string, timeoutMs = 60_000) =>
      waitFor(executionId, (current) => current.status === status, timeoutMs),

    waitForEnd: (executionId: string, timeoutMs = 180_000) =>
      waitFor(executionId, (current) => TERMINAL.includes(current.status), timeoutMs),

    /** Resumes a `waitForApproval` step as the identity behind this client's headers. Sent once, never retried. */
    resume: async (
      executionId: string,
      stepExecutionId: string,
      input: { approved: boolean }
    ): Promise<void> => {
      const response = await apiClient.post(api(`/executions/${executionId}/resume`), {
        headers: { ...allHeaders, 'elastic-api-version': '2023-10-31' },
        body: { input, stepExecutionId },
        responseType: 'json',
      });
      expect(response).toHaveStatusCode(200);
    },
  };
};

export const stepOf = (execution: WorkflowExecution, stepId: string): StepExecution => {
  const step = execution.stepExecutions.find((candidate) => candidate.stepId === stepId);
  if (!step) throw new Error(`No step ${stepId} in execution ${execution.id}`);

  return step;
};
