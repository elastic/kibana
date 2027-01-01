/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
import type { RunRequests } from './lib/resolve_run_request';
import { WorkflowsExecutionEnginePlugin } from './plugin';

jest.mock('./repositories/data_access_layer', () => {
  const actual = jest.requireActual('./repositories/data_access_layer');
  const { createDataClientJestMock } = jest.requireActual('./test_utils/data_client_jest_mock');
  return {
    ...actual,
    createDataClientBundle: jest.fn(() => createDataClientJestMock()),
  };
});
jest.mock('./lib/check_license', () => ({
  checkLicense: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./lib/get_user', () => ({
  getAuthenticatedUser: jest.fn().mockResolvedValue({
    executedBy: 'starter',
    user: { name: 'Starter', username: 'starter' },
  }),
}));

// A credential other than the starter's, as Owner mode will resolve.
const runRequest = httpServerMock.createKibanaRequest();
Object.defineProperty(runRequest, 'isFakeRequest', { value: true });
const { withRunRequest: actualWithRunRequest } = jest.requireActual<
  typeof import('./lib/resolve_run_request')
>('./lib/resolve_run_request');
const mockWithRunRequest = jest.fn(
  async <T>(
    { starterRequest }: Parameters<typeof actualWithRunRequest>[0],
    callback: (requests: RunRequests) => Promise<T>
  ): Promise<T> => callback({ starterRequest, runRequest })
);
jest.mock('./lib/resolve_run_request', () => ({
  ...jest.requireActual('./lib/resolve_run_request'),
  withRunRequest: <T>(
    args: Parameters<typeof actualWithRunRequest>[0],
    callback: (requests: RunRequests) => Promise<T>
  ) => mockWithRunRequest(args, callback),
}));

const mockRunWorkflow = jest.fn().mockResolvedValue(undefined);
jest.mock('./execution_functions', () => {
  const actual = jest.requireActual('./execution_functions');
  return { ...actual, runWorkflow: (...args: unknown[]) => mockRunWorkflow(...args) };
});

const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    createWorkflowExecution: mockCreateWorkflowExecution,
    updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      getWorkflow: jest.fn().mockResolvedValue(undefined),
      isWorkflowEnabled: jest.fn().mockResolvedValue(true),
    })),
  };
});

jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: jest.fn().mockResolvedValue(true),
    evaluateConcurrencyKey: jest.fn().mockReturnValue(null),
  })),
}));

const workflow = {
  id: 'wf-1',
  name: 'Workflow',
  enabled: true,
  definition: {
    name: 'Workflow',
    enabled: true,
    version: '1',
    triggers: [{ type: 'manual' }],
    steps: [],
  },
  yaml: 'name: Workflow',
  isTestRun: false,
} satisfies WorkflowExecutionEngineModel;

describe('starter and run requests', () => {
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;

  beforeEach(() => {
    jest.clearAllMocks();
    const plugin = new WorkflowsExecutionEnginePlugin(
      coreMock.createPluginInitializerContext({
        logging: { console: false },
        storage: { source: 'plain_index', dataRetention: '90d' },
        eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
      })
    );
    const coreSetup = coreMock.createSetup();
    plugin.setup(coreSetup as never, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as never);
    pluginStart = plugin.start(coreMock.createStart(), {
      taskManager,
      actions: {} as never,
      cloud: {} as never,
      workflowsExtensions: {} as never,
      licensing: licensingMock.createStart(),
    });
    coreSetup.getStartServices.mockResolvedValue([{}, {}, pluginStart] as never);
  });

  it('schedules a manual run as a task with the run request, though that request is a fake one', async () => {
    const starterRequest = httpServerMock.createKibanaRequest();

    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, starterRequest);

    expect(mockWithRunRequest).toHaveBeenCalledWith(
      expect.objectContaining({ starterRequest }),
      expect.any(Function)
    );
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ request: runRequest })
    );
  });

  it('runs inline with the run request when the starter is already in a task', async () => {
    const starterRequest = httpServerMock.createKibanaRequest();
    Object.defineProperty(starterRequest, 'isFakeRequest', { value: true });

    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, starterRequest);

    expect(taskManager.schedule).not.toHaveBeenCalled();
    expect(mockRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ fakeRequest: runRequest })
    );
  });

  it('schedules an alert run with the run request', async () => {
    const starterRequest = httpServerMock.createKibanaRequest();

    await pluginStart.scheduleWorkflow(workflow, { spaceId: 'default' }, starterRequest);

    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ request: runRequest })
    );
  });

  it('rejects reserved user run_as modes on executeWorkflowStep with the unsupported-mode error', async () => {
    const starterRequest = httpServerMock.createKibanaRequest();
    const ownerWorkflow: WorkflowExecutionEngineModel = {
      ...workflow,
      definition: { ...workflow.definition, settings: { run_as: 'owner' } },
    };
    mockWithRunRequest.mockImplementationOnce(actualWithRunRequest as never);

    await expect(
      pluginStart.executeWorkflowStep(ownerWorkflow, 'step-1', {}, {}, starterRequest)
    ).rejects.toThrow("Run as owner isn't supported on this path yet.");
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });
});
