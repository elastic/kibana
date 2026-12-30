/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { EsWorkflow, EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, WorkflowRepository } from '@kbn/workflows';
import {
  ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
  ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { WorkflowRunFixture } from '@kbn/workflows-execution-engine/test_helpers';
import { CHECK_WORKER_DEPENDENCIES_STEP_ID } from '../../../../common/step_types/check_worker_dependencies';

jest.setTimeout(120_000);

const EXECUTION_ID = 'fake_workflow_execution_id';
const CHILD_EXECUTION_ID = 'sweep-execution';

const sweepYaml = (): string => {
  const definition = getManagedWorkflowDefinition(ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID);
  if (!definition || !('yaml' in definition) || typeof definition.yaml !== 'string') {
    throw new Error(`Managed definition ${ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID} has no yaml`);
  }
  return definition.yaml;
};

const workerYaml = (): string => {
  const definition = getManagedWorkflowDefinition(
    ALERTZERO_WORKER_DETECTION_RULE_COVERAGE_WORKFLOW_ID
  );
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error('Rule Coverage worker definition has no YAML template');
  }
  return definition.yamlTemplate({
    settingsVersion: 1,
    autonomyLevel: 'assisted',
    scheduleInterval: '6h',
    extras: { lookbackDays: 14, maxGapsPerRun: 5 },
  });
};

const jsonResponse = (url: string, body: unknown, status: number) => ({
  request: { url },
  response: new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  }),
});

const createFixture = (): WorkflowRunFixture => {
  const fixture = new WorkflowRunFixture();
  Object.assign(fixture.fakeKibanaRequest, {
    headers: { authorization: 'ApiKey workflow-execution-test' },
    isFakeRequest: true,
  });
  const { coreStart } = fixture.dependencies;
  (coreStart.http.basePath.prepend as unknown as jest.Mock).mockImplementation(
    (path: string) => path
  );
  return fixture;
};

/**
 * Runs the shipped sweep through the real engine. `contextEngine` answers the dependency
 * check, every other Kibana request succeeds with an empty body, and `searchError` is what
 * the gap search throws.
 */
const runSweep = async ({
  contextEngine,
  searchError,
}: {
  contextEngine: number;
  searchError?: Error;
}): Promise<WorkflowRunFixture> => {
  const fixture = createFixture();
  const { coreStart } = fixture.dependencies;
  const fetch = jest.fn(async (path: string) => {
    const url = `http://localhost:5601${path}`;
    if (path.includes('/api/context_engine/ai_index/')) {
      return jsonResponse(url, { message: 'Not Found' }, contextEngine);
    }
    return jsonResponse(url, { results: [] }, 200);
  });
  (coreStart.http.selfClient as unknown as { asScoped: jest.Mock }).asScoped.mockReturnValue({
    fetch,
  });
  if (searchError) {
    // The `elasticsearch.search` step calls the user-scoped client. The engine's own reads use
    // the internal client, so that one stays untouched.
    const { asCurrentUser } = coreStart.elasticsearch.client.asScoped(fixture.fakeKibanaRequest);
    jest.mocked(asCurrentUser.transport.request).mockRejectedValue(searchError);
  }
  await fixture.runWorkflow({ workflowYaml: sweepYaml(), inputs: {} });
  return fixture;
};

/**
 * The shipped worker opens with the dependency guard, which only runs for a persisted managed
 * execution and has its own integration test. This test is about how the sweep failure reaches
 * the worker run, so the guard is stubbed as "nothing is missing".
 */
const stubGuardStep = (fixture: WorkflowRunFixture): void => {
  const definition = {
    id: CHECK_WORKER_DEPENDENCIES_STEP_ID,
    handler: async () => ({ output: { missing: [], unknown: [], message: '' } }),
  };
  fixture.dependencies.workflowsExtensions.hasStepDefinition = jest.fn(
    (type: string) => type === definition.id
  ) as never;
  fixture.dependencies.workflowsExtensions.getStepDefinition = jest.fn((type: string) =>
    type === definition.id ? definition : undefined
  ) as never;
};

/** Runs the shipped Rule Coverage worker with `sweep` as the execution of its sync child. */
const runWorker = async (sweep: EsWorkflowExecution): Promise<WorkflowRunFixture> => {
  const fixture = createFixture();
  stubGuardStep(fixture);
  jest.spyOn(WorkflowRepository.prototype, 'getWorkflow').mockResolvedValue({
    id: ALERTZERO_COVERAGE_WORKER_WORKFLOW_ID,
    enabled: true,
    valid: true,
    definition: { steps: [] },
  } as unknown as EsWorkflow);
  jest.mocked(fixture.workflowsExecutionEngineMock.executeWorkflow).mockImplementation(async () => {
    fixture.workflowExecutionRepositoryMock.workflowExecutions.set(CHILD_EXECUTION_ID, {
      ...sweep,
      id: CHILD_EXECUTION_ID,
    });
    return { workflowExecutionId: CHILD_EXECUTION_ID };
  });
  await fixture.runWorkflow({ workflowYaml: workerYaml(), inputs: {} });
  return fixture;
};

const executionOf = (fixture: WorkflowRunFixture): EsWorkflowExecution => {
  const execution = fixture.workflowExecutionRepositoryMock.workflowExecutions.get(EXECUTION_ID);
  if (!execution) {
    throw new Error('No execution recorded');
  }
  return execution;
};

const searchError = (type: string, reason: string, statusCode: number): Error =>
  new errors.ResponseError({
    body: { error: { type, reason, root_cause: [{ type, reason }] }, status: statusCode },
    statusCode,
    headers: {},
    warnings: [],
    meta: {} as never,
  });

describe('Rule Coverage worker when its sweep fails', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['Context Engine is unavailable', { contextEngine: 404 }, /^Context Engine is disabled/],
    [
      'the gaps index is closed',
      {
        contextEngine: 200,
        searchError: searchError('index_closed_exception', 'closed', 400),
      },
      /^Can't read coverage gaps from .*index_closed_exception/s,
    ],
  ])('fails the worker run with the sweep message when %s', async (_, sweepSetup, message) => {
    const sweep = executionOf(await runSweep(sweepSetup));

    expect(sweep.status).toBe(ExecutionStatus.FAILED);
    expect(sweep.error?.message).toMatch(message);

    const worker = executionOf(await runWorker(sweep));

    expect(worker.status).toBe(ExecutionStatus.FAILED);
    expect(worker.error?.message).toBe(sweep.error?.message);
  });

  // A project has no gaps index until the first hunt report writes a gap.
  it('completes the sweep when the gaps index does not exist yet', async () => {
    const sweep = executionOf(
      await runSweep({
        contextEngine: 200,
        searchError: searchError('index_not_found_exception', 'no such index', 404),
      })
    );

    expect(sweep.status).toBe(ExecutionStatus.COMPLETED);
  });
});
