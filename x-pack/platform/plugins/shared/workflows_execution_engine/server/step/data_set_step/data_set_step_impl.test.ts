/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ByteSizeValue } from '@kbn/config-schema';
import type { DataSetGraphNode } from '@kbn/workflows/graph';
import { DataSetStepImpl } from './data_set_step_impl';
import { type VariableWriteState, writeScopedVariables } from './write_scoped_variables';

jest.mock('./write_scoped_variables', () => ({
  writeScopedVariables: jest.fn(),
}));
import { createSecretScrubber } from '../../secrets/secret_scrubber';
import type { StepExecutionRuntime } from '../../workflow_context_manager/step_execution_runtime';
import type { WorkflowContextManager } from '../../workflow_context_manager/workflow_context_manager';
import type { WorkflowExecutionRuntimeManager } from '../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';

describe('DataSetStepImpl', () => {
  let dataSetStep: DataSetStepImpl;
  let mockStepExecutionRuntime: jest.Mocked<StepExecutionRuntime>;
  let mockWorkflowRuntime: jest.Mocked<WorkflowExecutionRuntimeManager>;
  let mockWorkflowLogger: jest.Mocked<IWorkflowEventLogger>;
  let variableWriteState: VariableWriteState;
  let mockNode: DataSetGraphNode;

  let stepContextAbortController: AbortController;
  let mockContextManager: jest.Mocked<
    Pick<WorkflowContextManager, 'renderObjectAccordingToContextAsync' | 'getDependencies'>
  > & {
    abortController: AbortController;
  };

  beforeEach(() => {
    stepContextAbortController = new AbortController();
    mockContextManager = {
      getContext: jest.fn().mockReturnValue({
        workflow: { id: 'test', name: 'test', enabled: true, spaceId: 'default' },
      }),
      getDependencies: jest.fn().mockReturnValue({
        config: { maxResponseSize: new ByteSizeValue(10 * 1024 * 1024) },
      }),
      renderObjectAccordingToContextAsync: jest.fn(async (value: Record<string, unknown>) => value),
      abortController: stepContextAbortController,
    } as any;

    mockStepExecutionRuntime = {
      contextManager: mockContextManager,
      startStep: jest.fn().mockResolvedValue(undefined),
      finishStep: jest.fn().mockResolvedValue(undefined),
      failStep: jest.fn().mockResolvedValue(undefined),
      setInput: jest.fn().mockResolvedValue(undefined),
      getCurrentStepState: jest.fn(),
      setCurrentStepState: jest.fn().mockResolvedValue(undefined),
      stepExecutionId: 'test-step-exec-id',
      abortController: stepContextAbortController,
      flushEventLogs: jest.fn().mockResolvedValue(undefined),
      scopeStack: { stackFrames: [] },
      node: {},
    } as any;

    mockWorkflowRuntime = {
      navigateToNextNode: jest.fn(),
    } as any;
    variableWriteState = {
      workflowExecutionState: {
        getWorkflowExecution: jest.fn(),
        updateWorkflowExecution: jest.fn(),
        getStepExecution: jest.fn(),
        upsertStep: jest.fn(),
        getLatestStepExecution: jest.fn(),
      },
      stepIoService: { write: jest.fn() },
    };

    mockWorkflowLogger = {
      logInfo: jest.fn(),
      logError: jest.fn(),
      logDebug: jest.fn(),
    } as any;

    mockNode = {
      id: 'test-data-set-step',
      type: 'data.set',
      stepId: 'test-data-set-step',
      stepType: 'data.set',
      configuration: {
        name: 'test-data-set-step',
        type: 'data.set',
        with: {
          user_id: '12345',
          email: 'user@example.com',
          is_active: true,
        },
      },
    };

    dataSetStep = new DataSetStepImpl(
      mockNode,
      mockStepExecutionRuntime,
      mockWorkflowRuntime,
      mockWorkflowLogger,
      variableWriteState
    );
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getInput', () => {
    it('should render the with configuration', async () => {
      const input = await dataSetStep.getInput();

      expect(mockContextManager.renderObjectAccordingToContextAsync).toHaveBeenCalledWith({
        user_id: '12345',
        email: 'user@example.com',
        is_active: true,
      });
      expect(input).toEqual({
        user_id: '12345',
        email: 'user@example.com',
        is_active: true,
      });
    });

    it('should handle empty with configuration', async () => {
      mockNode.configuration.with = {};
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      const input = await dataSetStep.getInput();

      expect(input).toEqual({});
    });
  });

  describe('run', () => {
    it('should set variables and return them as output', async () => {
      await dataSetStep.run();

      const expected = {
        user_id: '12345',
        email: 'user@example.com',
        is_active: true,
      };
      expect(writeScopedVariables).toHaveBeenCalledWith({
        variables: expected,
        stackFrames: [],
        ...variableWriteState,
      });
      // Dual write: step output remains for history/UI.
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        expected,
        expect.any(Number)
      );
      expect(mockWorkflowLogger.logDebug).toHaveBeenCalledWith('Set 3 variable(s)');
    });

    it('should preserve string values', async () => {
      mockNode.configuration.with = {
        name: 'John Doe',
        message: 'Hello World',
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          name: 'John Doe',
          message: 'Hello World',
        },
        expect.any(Number)
      );
    });

    it('should preserve number values', async () => {
      mockNode.configuration.with = {
        age: 25,
        count: 100,
        price: 99.99,
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          age: 25,
          count: 100,
          price: 99.99,
        },
        expect.any(Number)
      );
    });

    it('should preserve boolean values', async () => {
      mockNode.configuration.with = {
        is_active: true,
        is_verified: false,
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          is_active: true,
          is_verified: false,
        },
        expect.any(Number)
      );
    });

    it('should preserve nested objects', async () => {
      mockNode.configuration.with = {
        profile: {
          name: 'John Doe',
          age: 30,
          address: {
            city: 'San Francisco',
            country: 'USA',
          },
        },
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          profile: {
            name: 'John Doe',
            age: 30,
            address: {
              city: 'San Francisco',
              country: 'USA',
            },
          },
        },
        expect.any(Number)
      );
    });

    it('should preserve arrays', async () => {
      mockNode.configuration.with = {
        tags: ['workflow', 'automation', 'data'],
        numbers: [1, 2, 3, 4, 5],
        mixed: ['string', 42, true, { key: 'value' }],
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          tags: ['workflow', 'automation', 'data'],
          numbers: [1, 2, 3, 4, 5],
          mixed: ['string', 42, true, { key: 'value' }],
        },
        expect.any(Number)
      );
    });

    it('should handle empty object', async () => {
      mockNode.configuration.with = {};
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      // Empty object: output is `{}`, which serialises to a 2-byte string —
      // still a positive size, hence `expect.any(Number)`.
      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith({}, expect.any(Number));
      expect(mockWorkflowLogger.logDebug).toHaveBeenCalledWith('Set 0 variable(s)');
    });

    it('should handle null and undefined values', async () => {
      mockNode.configuration.with = {
        nullable: null,
        optional: undefined,
      };
      dataSetStep = new DataSetStepImpl(
        mockNode,
        mockStepExecutionRuntime,
        mockWorkflowRuntime,
        mockWorkflowLogger,
        variableWriteState
      );

      await dataSetStep.run();

      expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledWith(
        {
          nullable: null,
          optional: undefined,
        },
        expect.any(Number)
      );
    });

    it('should error when input is not an object', async () => {
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue(
        'not an object' as any
      );

      await dataSetStep.run();

      expect(writeScopedVariables).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.failStep).toHaveBeenCalled();
      expect(mockWorkflowLogger.logError).toHaveBeenCalledWith(
        'Failed to set variables: invalid input type',
        expect.any(Error)
      );
    });

    it('should error when input is an array', async () => {
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue([1, 2, 3] as any);

      await dataSetStep.run();

      expect(writeScopedVariables).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.failStep).toHaveBeenCalled();
      expect(mockWorkflowLogger.logError).toHaveBeenCalledWith(
        'Failed to set variables: invalid input type',
        expect.any(Error)
      );
    });

    it('should error when input is null', async () => {
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue(null as any);

      await dataSetStep.run();

      expect(writeScopedVariables).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.failStep).toHaveBeenCalled();
    });

    it('stores a secret as its mask', async () => {
      const secret = 'sup3r-s3cret-api-key';
      const scrubber = createSecretScrubber();
      scrubber.add({ value: secret, name: 'api_key' });
      mockContextManager.getDependencies.mockReturnValue({
        config: { maxResponseSize: new ByteSizeValue(10 * 1024 * 1024) },
        workflowSecrets: { values: new Map([['api_key', secret]]), scrubber },
      } as any);
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue({
        token: `Bearer ${secret}`,
        count: 2,
      });

      await dataSetStep.run();

      expect(writeScopedVariables).toHaveBeenCalledWith({
        variables: { token: 'Bearer [secrets.api_key]', count: 2 },
        stackFrames: [],
        ...variableWriteState,
      });
    });

    it('writes nothing when the output is over the size limit', async () => {
      mockContextManager.getDependencies.mockReturnValue({
        config: { maxResponseSize: new ByteSizeValue(10) },
      } as any);
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue({
        payload: 'x'.repeat(100),
      });

      await dataSetStep.run();

      expect(writeScopedVariables).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.failStep).toHaveBeenCalled();
      expect(mockStepExecutionRuntime.finishStep).not.toHaveBeenCalled();
    });

    it('writes nothing when a value cannot be checked for secrets', async () => {
      const scrubber = createSecretScrubber();
      mockContextManager.getDependencies.mockReturnValue({
        config: { maxResponseSize: new ByteSizeValue(10 * 1024 * 1024) },
        workflowSecrets: { values: new Map(), scrubber },
      } as any);
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      mockContextManager.renderObjectAccordingToContextAsync.mockResolvedValue(circular);

      await dataSetStep.run();

      expect(writeScopedVariables).not.toHaveBeenCalled();
      expect(mockStepExecutionRuntime.failStep).toHaveBeenCalled();
      expect(mockStepExecutionRuntime.finishStep).not.toHaveBeenCalled();
    });

    describe('output size forwarding for eviction', () => {
      // The base atomic node now folds size measurement into finishStep —
      // there is no longer a standalone `recordOutputSize` call to assert on.
      // We verify the same intent by checking the second arg of finishStep,
      // which the IO service uses for the eviction decision.
      it('forwards a positive byte count to finishStep on success', async () => {
        await dataSetStep.run();

        expect(mockStepExecutionRuntime.finishStep).toHaveBeenCalledTimes(1);
        const [, sizeBytes] = mockStepExecutionRuntime.finishStep.mock.calls[0];
        expect(typeof sizeBytes).toBe('number');
        expect(sizeBytes).toBeGreaterThan(0);
      });
    });
  });
});
