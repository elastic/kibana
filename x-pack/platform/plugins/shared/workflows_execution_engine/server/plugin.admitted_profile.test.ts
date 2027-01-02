/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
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
// An API key caller: the authenticated user has no profile.
jest.mock('./lib/get_user', () => ({
  getAuthenticatedUser: jest.fn().mockResolvedValue({
    executedBy: 'api-key-user',
    user: { name: 'api-key-user', username: 'api-key-user' },
  }),
}));

const mockCreateWorkflowExecution = jest.fn();
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    createWorkflowExecution: mockCreateWorkflowExecution,
    updateWorkflowExecution: jest.fn().mockResolvedValue(undefined),
  })),
}));

const mockGetWorkflow = jest.fn();
jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      getWorkflow: mockGetWorkflow,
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

const workflow: WorkflowExecutionEngineModel = {
  id: 'wf-private',
  name: 'Private workflow',
  enabled: true,
  definition: {
    name: 'Private workflow',
    enabled: true,
    version: '1',
    triggers: [{ type: 'manual' }],
    steps: [],
  },
  yaml: 'name: Private workflow',
  isTestRun: false,
};

describe('admitted profile', () => {
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  const request = {} as KibanaRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateWorkflowExecution.mockResolvedValue(undefined);

    const plugin = new WorkflowsExecutionEnginePlugin(
      coreMock.createPluginInitializerContext({
        logging: { console: false },
        storage: { source: 'plain_index', dataRetention: '90d' },
        eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
      })
    );
    plugin.setup(coreMock.createSetup() as never, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });

    coreStart = coreMock.createStart();
    const taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as never);
    pluginStart = plugin.start(coreStart, {
      taskManager,
      actions: {} as never,
      cloud: {} as never,
      workflowsExtensions: {} as never,
      licensing: licensingMock.createStart(),
    });
  });

  it('stores the admitted profile on the execution document for a private workflow', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: workflow.id,
      enabled: true,
      owner_id: 'u_alice',
      access_control: { access_mode: 'private', entries: [] },
    });
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_alice');

    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request);

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        admittedProfileUid: 'u_alice',
        executedByUser: { name: 'api-key-user', username: 'api-key-user' },
      }),
      expect.anything()
    );
  });

  it('stores no admitted profile for a workflow without access control', async () => {
    mockGetWorkflow.mockResolvedValue({ id: workflow.id, enabled: true });

    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request);

    expect(coreStart.userProfile.getCurrentProfileId).not.toHaveBeenCalled();
    expect(mockCreateWorkflowExecution.mock.calls[0][0]).not.toHaveProperty('admittedProfileUid');
  });

  it('refuses a private workflow whose resolved profile has no access, without storing it', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: workflow.id,
      enabled: true,
      owner_id: 'u_alice',
      access_control: { access_mode: 'private', entries: [] },
    });
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_bob');

    await expect(
      pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request)
    ).rejects.toThrow('You do not have permission to execute this workflow.');
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('stores the admitted profile when testing a saved private workflow with unsaved YAML via an API key', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: workflow.id,
      enabled: true,
      owner_id: 'u_alice',
      access_control: { access_mode: 'private', entries: [] },
    });
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_alice');

    await pluginStart.executeWorkflow(
      { ...workflow, isTestRun: true, isEphemeral: true },
      { spaceId: 'default' },
      request
    );

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        admittedProfileUid: 'u_alice',
        executedByUser: { name: 'api-key-user', username: 'api-key-user' },
      }),
      expect.anything()
    );
  });

  it('stores the admitted profile when testing a single step of a saved private workflow via an API key', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: workflow.id,
      enabled: true,
      owner_id: 'u_alice',
      access_control: { access_mode: 'private', entries: [] },
    });
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_alice');

    await pluginStart.executeWorkflowStep(
      { ...workflow, isTestRun: true, isEphemeral: true, spaceId: 'default' },
      'step-1',
      undefined,
      {},
      request
    );

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        admittedProfileUid: 'u_alice',
        stepId: 'step-1',
        executedByUser: { name: 'api-key-user', username: 'api-key-user' },
      })
    );
  });

  it('refuses editor YAML and single-step tests on a saved private workflow for an unauthorized profile', async () => {
    mockGetWorkflow.mockResolvedValue({
      id: workflow.id,
      enabled: true,
      owner_id: 'u_alice',
      access_control: { access_mode: 'private', entries: [] },
    });
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_bob');

    await expect(
      pluginStart.executeWorkflow(
        { ...workflow, isTestRun: true, isEphemeral: true },
        { spaceId: 'default' },
        request
      )
    ).rejects.toThrow('You do not have permission to execute this workflow.');

    await expect(
      pluginStart.executeWorkflowStep(
        { ...workflow, isTestRun: true, isEphemeral: true, spaceId: 'default' },
        'step-1',
        undefined,
        {},
        request
      )
    ).rejects.toThrow('You do not have permission to execute this workflow.');

    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
  });
});
