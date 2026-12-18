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
import { ExecutionStatus, type WorkflowExecutionEngineModel } from '@kbn/workflows';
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
    executedBy: 'test-user',
    user: { name: 'Test User', username: 'test-user' },
  }),
}));

const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockUpdateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    createWorkflowExecution: mockCreateWorkflowExecution,
    updateWorkflowExecution: mockUpdateWorkflowExecution,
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

const workflow: WorkflowExecutionEngineModel = {
  id: 'wf-conditional',
  name: 'Conditional',
  enabled: true,
  definition: {
    name: 'Conditional',
    enabled: true,
    version: '1',
    triggers: [
      {
        type: 'manual',
        inputs: {
          properties: { kind: { type: 'string', enum: ['bug', 'idea'] } },
          required: ['kind'],
          if: { properties: { kind: { const: 'bug' } }, required: ['kind'] },
          then: {
            properties: {
              steps: { type: 'string' },
              severity: { type: 'string', default: 'low' },
            },
            required: ['steps'],
          },
          else: { properties: { use_case: { type: 'string' } } },
        },
      },
    ],
    steps: [],
  },
  yaml: 'name: Conditional',
  isTestRun: false,
};

describe('executeWorkflow inputs', () => {
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  const request = {} as KibanaRequest;

  beforeEach(() => {
    jest.clearAllMocks();
    const plugin = new WorkflowsExecutionEnginePlugin(
      coreMock.createPluginInitializerContext({
        logging: { console: false },
        storage: { source: 'plain_index', dataRetention: '90d' },
        eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
      })
    );
    plugin.setup(coreMock.createSetup() as any, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as any,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as any,
    });
    const taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as any);
    pluginStart = plugin.start(coreMock.createStart(), {
      taskManager,
      actions: {} as any,
      cloud: {} as any,
      workflowsExtensions: {} as any,
      licensing: licensingMock.createStart(),
    });
  });

  // Elasticsearch merges a partial update into the stored inputs, so the first save must hold
  // the final inputs.
  const firstSavedDocument = () => mockCreateWorkflowExecution.mock.calls[0][0];

  it.each([
    [{ kind: 'idea', steps: 'x' }, { kind: 'idea' }],
    [
      { kind: 'bug', steps: 's', use_case: 'u' },
      { kind: 'bug', steps: 's', severity: 'low' },
    ],
  ])('saves %j as %j', async (inputs, expected) => {
    await pluginStart.executeWorkflow(workflow, { spaceId: 'default', inputs }, request);

    expect(firstSavedDocument().context.inputs).toEqual(expected);
    expect(mockUpdateWorkflowExecution).not.toHaveBeenCalledWith(
      expect.objectContaining({ context: expect.anything() })
    );
  });

  it('saves the execution as FAILED when the inputs are not valid', async () => {
    const { workflowExecutionId } = await pluginStart.executeWorkflow(
      workflow,
      { spaceId: 'default', inputs: { kind: 'bug' } },
      request
    );

    expect(firstSavedDocument()).toMatchObject({
      id: workflowExecutionId,
      status: ExecutionStatus.FAILED,
      error: { type: 'InputValidationError', message: expect.stringContaining('steps') },
    });
  });
});
