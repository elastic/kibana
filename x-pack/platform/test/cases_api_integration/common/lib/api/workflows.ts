/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type SuperTest from 'supertest';
import type {
  RunCaseWorkflowRequest,
  RunCaseWorkflowResponse,
} from '@kbn/cases-plugin/common/types/api';
import { getRunCaseWorkflowUrl } from '@kbn/cases-plugin/common/api';
import type { User } from '../authentication/types';
import { superUser } from '../authentication/users';
import { getSpaceUrlPrefix, setupAuth } from './helpers';

/** Workflow management API version required by the public versioned routes. */
const WORKFLOWS_API_VERSION = '2023-10-31';
const WORKFLOWS_INTERNAL_API_VERSION = '1';
const TRIGGER_EVENTS_PAGE_SIZE = 100;

/**
 * Creates a workflow via POST /api/workflows/workflow.
 * Returns the created workflow id.
 */
export const createWorkflow = async ({
  supertest: st,
  yaml,
  auth = { user: superUser, space: null },
  expectedHttpCode = 200,
}: {
  supertest: SuperTest.Agent;
  yaml: string;
  auth?: { user: User; space: string | null } | null;
  expectedHttpCode?: number;
}): Promise<string> => {
  const apiCall = st.post(`${getSpaceUrlPrefix(auth?.space)}/api/workflows/workflow`);

  void setupAuth({ apiCall, headers: {}, auth });

  const { body } = await apiCall
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', WORKFLOWS_API_VERSION)
    .send({ yaml })
    .expect(expectedHttpCode);

  return (body as { id: string }).id;
};

/**
 * Deletes a workflow via DELETE /api/workflows/workflow/{workflowId}?force=true.
 */
export const deleteWorkflow = async ({
  supertest: st,
  workflowId,
  auth = { user: superUser, space: null },
}: {
  supertest: SuperTest.Agent;
  workflowId: string;
  auth?: { user: User; space: string | null } | null;
}): Promise<void> => {
  const apiCall = st.delete(
    `${getSpaceUrlPrefix(
      auth?.space
    )}/api/workflows/workflow/${workflowId}?force=true&acknowledgeAclLoss=true`
  );

  void setupAuth({ apiCall, headers: {}, auth });

  await apiCall
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', WORKFLOWS_API_VERSION)
    .expect(200);
};

/** The parts of a workflow execution the Cases suites assert on. */
export interface WorkflowExecutionSummary {
  status: string;
  /** The context the execution started from; on alert runs, `event` holds the expanded alerts. */
  context?: {
    event?: {
      alerts?: Array<{ _id: string; _index: string }>;
      rule?: { id: string };
    };
  };
}

/**
 * Gets a workflow execution via GET /api/workflows/executions/{executionId}.
 */
export const getWorkflowExecution = async ({
  supertest: st,
  executionId,
  auth = { user: superUser, space: null },
}: {
  supertest: SuperTest.Agent;
  executionId: string;
  auth?: { user: User; space: string | null } | null;
}): Promise<WorkflowExecutionSummary> => {
  const apiCall = st.get(
    `${getSpaceUrlPrefix(auth?.space)}/api/workflows/executions/${executionId}`
  );

  void setupAuth({ apiCall, headers: {}, auth });

  const { body } = await apiCall.set('elastic-api-version', WORKFLOWS_API_VERSION).expect(200);

  return body as WorkflowExecutionSummary;
};

/**
 * Runs a workflow via POST /api/workflows/workflow/{workflowId}/run.
 * Returns the execution id.
 */
export const runWorkflow = async ({
  supertest: st,
  workflowId,
  inputs = {},
  auth = { user: superUser, space: null },
}: {
  supertest: SuperTest.Agent;
  workflowId: string;
  inputs?: Record<string, unknown>;
  auth?: { user: User; space: string | null } | null;
}): Promise<string> => {
  const apiCall = st.post(
    `${getSpaceUrlPrefix(auth?.space)}/api/workflows/workflow/${workflowId}/run`
  );

  void setupAuth({ apiCall, headers: {}, auth });

  const { body } = await apiCall
    .set('kbn-xsrf', 'true')
    .set('elastic-api-version', WORKFLOWS_API_VERSION)
    .send({ inputs })
    .expect(200);

  return (body as { workflowExecutionId: string }).workflowExecutionId;
};

/** The parts of a step execution the Cases suites assert on. */
export interface WorkflowStepExecutionSummary {
  stepId: string;
  status: string;
  workflowRunId: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: unknown;
}

/**
 * Lists the executions of one step across every run of a workflow, with their input and output,
 * via GET /api/workflows/workflow/{workflowId}/executions/steps.
 */
export const getWorkflowStepExecutions = async ({
  supertest: st,
  workflowId,
  stepId,
  auth = { user: superUser, space: null },
}: {
  supertest: SuperTest.Agent;
  workflowId: string;
  stepId: string;
  auth?: { user: User; space: string | null } | null;
}): Promise<WorkflowStepExecutionSummary[]> => {
  const apiCall = st.get(
    `${getSpaceUrlPrefix(auth?.space)}/api/workflows/workflow/${workflowId}/executions/steps`
  );

  void setupAuth({ apiCall, headers: {}, auth });

  const { body } = await apiCall
    .set('elastic-api-version', WORKFLOWS_API_VERSION)
    .query({ stepId, includeInput: true, includeOutput: true })
    .expect(200);

  return (body as { results: WorkflowStepExecutionSummary[] }).results;
};

/** A trigger event logged by the workflows engine. */
export interface LoggedTriggerEvent {
  triggerId: string;
  payload: Record<string, unknown>;
}

/**
 * Reads the events of one trigger logged since `from`, via the workflows trigger event log API.
 * `.workflows-events` is a system data stream and its `payload` is not indexed, so callers
 * filter the payload in code. Only the first page is read.
 */
export const searchTriggerEvents = async ({
  supertest: st,
  triggerId,
  from,
  auth = { user: superUser, space: null },
}: {
  supertest: SuperTest.Agent;
  triggerId: string;
  from: string;
  auth?: { user: User; space: string | null } | null;
}): Promise<LoggedTriggerEvent[]> => {
  const apiCall = st.post(
    `${getSpaceUrlPrefix(auth?.space)}/internal/workflows/trigger_events/_search`
  );

  void setupAuth({ apiCall, headers: {}, auth });

  const { body } = await apiCall
    .set('kbn-xsrf', 'true')
    .set('x-elastic-internal-origin', 'foo')
    .set('elastic-api-version', WORKFLOWS_INTERNAL_API_VERSION)
    .send({ kql: `triggerId: "${triggerId}"`, from, size: TRIGGER_EVENTS_PAGE_SIZE })
    .expect(200);

  return (body as { hits: Array<{ source: LoggedTriggerEvent }> }).hits.map(({ source }) => source);
};

/**
 * Calls POST /internal/cases/workflows/{workflowId}/run.
 * Returns the parsed body; callers should assert on expectedHttpCode and the body shape.
 */
export const runCaseWorkflow = async ({
  supertest: st,
  workflowId,
  params,
  expectedHttpCode = 200,
  auth = { user: superUser, space: null },
  headers = {},
}: {
  supertest: SuperTest.Agent;
  workflowId: string;
  params: RunCaseWorkflowRequest;
  expectedHttpCode?: number;
  auth?: { user: User; space: string | null } | null;
  headers?: Record<string, string | string[]>;
}): Promise<RunCaseWorkflowResponse> => {
  const apiCall = st.post(`${getSpaceUrlPrefix(auth?.space)}${getRunCaseWorkflowUrl(workflowId)}`);

  void setupAuth({ apiCall, headers, auth });

  const { body } = await apiCall
    .set('kbn-xsrf', 'true')
    .set('x-elastic-internal-origin', 'foo')
    .set(headers)
    .send(params)
    .expect(expectedHttpCode);

  return body as RunCaseWorkflowResponse;
};
