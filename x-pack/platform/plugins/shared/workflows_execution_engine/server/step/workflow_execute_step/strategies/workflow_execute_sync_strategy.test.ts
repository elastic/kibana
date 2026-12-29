/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { EsWorkflow } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowExecuteSyncStrategy } from './workflow_execute_sync_strategy';
import type { StepExecutionRepository } from '../../../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../../../repositories/workflow_execution_repository';
import type { WorkflowsExecutionEnginePluginStart } from '../../../types';
import {
  INPUT_RECORDED_STATE_KEY,
  type StepExecutionRuntime,
} from '../../../workflow_context_manager/step_execution_runtime';
import type { IWorkflowEventLogger } from '../../../workflow_event_logger';

const createMockWorkflow = (overrides: Partial<EsWorkflow> = {}): EsWorkflow =>
  ({
    id: 'child-workflow-id',
    name: 'Child Workflow',
    enabled: true,
    valid: true,
    definition: {},
    yaml: 'steps: []',
    ...overrides,
  }) as EsWorkflow;

describe('WorkflowExecuteSyncStrategy', () => {
  let strategy: WorkflowExecuteSyncStrategy;
  let mockEngine: jest.Mocked<WorkflowsExecutionEnginePluginStart>;
  let mockExecRepo: jest.Mocked<WorkflowExecutionRepository>;
  let mockStepRepo: jest.Mocked<StepExecutionRepository>;
  let mockStepRuntime: jest.Mocked<StepExecutionRuntime>;
  let mockLogger: jest.Mocked<IWorkflowEventLogger>;
  let mockIoClient: { getByIds: jest.Mock };
  let mockRequest: KibanaRequest;

  beforeEach(() => {
    mockEngine = {
      executeWorkflow: jest.fn().mockResolvedValue({ workflowExecutionId: 'child-exec-1' }),
    } as any;

    mockIoClient = {
      getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
    };

    mockExecRepo = {
      getWorkflowExecutionById: jest.fn(),
    } as any;

    mockStepRepo = {
      getStepExecutionsByWorkflowExecution: jest.fn().mockResolvedValue([]),
    } as any;

    mockStepRuntime = {
      workflowExecution: {
        id: 'parent-exec-1',
        workflowId: 'parent-workflow-id',
        isTestRun: false,
        spaceId: 'default',
        context: {},
      },
      node: { stepId: 'sync-step-1' },
      stepExecutionId: 'sync-step-exec-1',
      abortController: new AbortController(),
      getCurrentStepState: jest.fn().mockReturnValue(undefined),
      setCurrentStepState: jest.fn(),
      tryEnterWaitUntil: jest.fn().mockReturnValue(true),
      updateWorkflowExecution: jest.fn(),
    } as any;

    mockLogger = {
      logInfo: jest.fn(),
      logDebug: jest.fn(),
      logError: jest.fn(),
    } as any;

    mockRequest = {} as KibanaRequest;

    strategy = new WorkflowExecuteSyncStrategy(
      mockEngine,
      mockExecRepo,
      mockStepRepo,
      mockIoClient as any,
      mockStepRuntime,
      mockLogger
    );
  });

  it('keeps the saved caller name separate from the prefixed runtime step ID', async () => {
    mockStepRuntime.node.stepId = 'workflow-level-on-failure_fail_child';
    await strategy.execute(createMockWorkflow(), {}, 'default', mockRequest, 0, true, 'child');
    expect(mockEngine.executeWorkflow).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        inheritParentIdentity: true,
        parentStepId: 'workflow-level-on-failure_fail_child',
        parentStepName: 'child',
      }),
      mockRequest
    );
  });

  describe('initial execution (no existing state)', () => {
    it('should schedule sub-workflow and return waiting status', async () => {
      const result = await strategy.execute(
        createMockWorkflow(),
        { param1: 'value1' },
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('waiting');
      expect(mockEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'child-workflow-id', isTestRun: false, isEphemeral: false }),
        expect.objectContaining({
          spaceId: 'default',
          inputs: { param1: 'value1' },
          triggeredBy: 'workflow-step',
          parentWorkflowInvocation: 'sync',
          parentWorkflowId: 'parent-workflow-id',
          parentWorkflowExecutionId: 'parent-exec-1',
          parentStepId: 'sync-step-1',
          parentStepExecutionId: 'sync-step-exec-1',
          parentDepth: 0,
        }),
        mockRequest
      );
    });

    it('forwards document version from repository-loaded workflow', async () => {
      await strategy.execute(
        createMockWorkflow({ version: 5 }),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(mockEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'child-workflow-id', version: 5 }),
        expect.any(Object),
        mockRequest
      );
    });

    it('should save wait state with execution ID (no pollCount)', async () => {
      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(mockStepRuntime.setCurrentStepState).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: 'child-workflow-id',
          executionId: 'child-exec-1',
        })
      );
      const savedState = mockStepRuntime.setCurrentStepState.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(savedState).not.toHaveProperty('pollCount');
    });

    it('should enter WAITING_FOR_CHILD (callback model, not poll delay)', async () => {
      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(mockStepRuntime.tryEnterWaitUntil).toHaveBeenCalledWith(
        undefined,
        ExecutionStatus.WAITING_FOR_CHILD
      );
    });

    it('starts the child when step state only records that input was written', async () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({
        [INPUT_RECORDED_STATE_KEY]: true,
      });

      const result = await strategy.execute(
        createMockWorkflow(),
        { param1: 'value1' },
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('waiting');
      expect(mockEngine.executeWorkflow).toHaveBeenCalled();
      expect(mockExecRepo.getWorkflowExecutionById).toHaveBeenCalledWith('child-exec-1', 'default');
    });

    it('should propagate isTestRun flag', async () => {
      (mockStepRuntime.workflowExecution as any).isTestRun = true;

      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(mockEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({ isTestRun: true, isEphemeral: false }),
        expect.any(Object),
        mockRequest
      );
    });

    it("passes the parent's fast-resume deadline on to the child unchanged", async () => {
      const fastResumeUntil = Date.now() + 60_000;
      (mockStepRuntime.workflowExecution as any).context = { fastResumeUntil };

      await strategy.execute(createMockWorkflow(), {}, 'default', mockRequest, 0, false, 's1');

      expect(mockEngine.executeWorkflow.mock.calls[0][1]).toHaveProperty(
        'fastResumeUntil',
        fastResumeUntil
      );
    });

    it.each([
      ['has no deadline', {}],
      ['has an expired deadline', { fastResumeUntil: Date.now() - 1 }],
    ])('does not mark the child for a fast resume when the parent %s', async (_, context) => {
      (mockStepRuntime.workflowExecution as any).context = context;

      await strategy.execute(createMockWorkflow(), {}, 'default', mockRequest, 0, false, 's1');

      expect(mockEngine.executeWorkflow.mock.calls[0][1]).not.toHaveProperty('fastResumeUntil');
    });

    it('fails the step instead of waiting when the child is already terminal after start', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.FAILED,
        error: { type: 'MissingExecutionIdentityError', message: 'no execution identity attached' },
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('no execution identity attached');
      expect(mockStepRuntime.setCurrentStepState).toHaveBeenCalledWith(
        expect.objectContaining({ executionId: 'child-exec-1' })
      );
      expect(mockStepRuntime.tryEnterWaitUntil).not.toHaveBeenCalled();
    });

    it('still waits when the child is not yet terminal after start', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.RUNNING,
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('waiting');
      expect(mockStepRuntime.tryEnterWaitUntil).toHaveBeenCalledWith(
        undefined,
        ExecutionStatus.WAITING_FOR_CHILD
      );
    });

    it('returns cancelled without waiting when the step is aborted during the child read', async () => {
      mockExecRepo.getWorkflowExecutionById.mockImplementation(async () => {
        mockStepRuntime.abortController.abort();
        return { id: 'child-exec-1', status: ExecutionStatus.RUNNING } as any;
      });

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result).toEqual({ status: 'cancelled' });
      expect(mockStepRuntime.tryEnterWaitUntil).not.toHaveBeenCalled();
    });

    it('still waits when reading the child after start throws', async () => {
      mockExecRepo.getWorkflowExecutionById.mockRejectedValue(new Error('es down'));

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('waiting');
      expect(mockStepRuntime.tryEnterWaitUntil).toHaveBeenCalled();
    });

    it('should return failed when engine throws', async () => {
      mockEngine.executeWorkflow.mockRejectedValue(new Error('Engine failed'));

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result).toEqual({
        status: 'failed',
        error: expect.objectContaining({ message: 'Engine failed' }),
      });
    });
  });

  describe('execution chain in the child context', () => {
    const getChildContext = (): Record<string, unknown> =>
      mockEngine.executeWorkflow.mock.calls[0][1] as Record<string, unknown>;

    it("makes a top-level parent the only hop of its direct child's chain", async () => {
      (mockStepRuntime.workflowExecution as any).context = {};

      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(getChildContext()).toEqual(
        expect.objectContaining({
          executionChain: [
            { executionId: 'parent-exec-1', invocation: 'sync', workflowId: 'parent-workflow-id' },
          ],
        })
      );
    });

    it("appends the parent to a grandchild's chain after the top-level hop", async () => {
      (mockStepRuntime.workflowExecution as any).context = {
        executionChain: [
          { executionId: 'top-exec-1', invocation: 'sync', workflowId: 'top-workflow-id' },
        ],
        parentWorkflowExecutionId: 'top-exec-1',
        parentWorkflowId: 'top-workflow-id',
      };
      (mockStepRuntime.workflowExecution as any).triggeredBy = 'workflow-step';

      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        1,
        false,
        'sync-step-1'
      );

      expect(getChildContext()).toEqual(
        expect.objectContaining({
          executionChain: [
            { executionId: 'top-exec-1', invocation: 'sync', workflowId: 'top-workflow-id' },
            { executionId: 'parent-exec-1', invocation: 'sync', workflowId: 'parent-workflow-id' },
          ],
          parentWorkflowExecutionId: 'parent-exec-1',
          parentWorkflowId: 'parent-workflow-id',
        })
      );
    });

    it('keeps the execution chain next to an inherited service account', async () => {
      (mockStepRuntime.workflowExecution as any).context = {};

      await strategy.execute(createMockWorkflow(), {}, 'default', mockRequest, 0, true, 'child');

      expect(getChildContext()).toEqual(
        expect.objectContaining({
          executionChain: [
            { executionId: 'parent-exec-1', invocation: 'sync', workflowId: 'parent-workflow-id' },
          ],
          inheritParentIdentity: true,
          parentStepName: 'child',
        })
      );
    });

    it('omits the chain when the parent is a child without a stored chain', async () => {
      (mockStepRuntime.workflowExecution as any).context = {
        parentWorkflowExecutionId: 'unknown-exec',
        parentWorkflowId: 'unknown-workflow-id',
      };
      (mockStepRuntime.workflowExecution as any).triggeredBy = 'workflow-step';

      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        1,
        false,
        'sync-step-1'
      );

      expect(getChildContext()).not.toHaveProperty('executionChain');
      expect(getChildContext()).toEqual(
        expect.objectContaining({ parentWorkflowInvocation: 'sync' })
      );
    });

    it("forwards the parent's event chain with the parent marked as visited", async () => {
      Object.assign(mockStepRuntime.workflowExecution, {
        eventChainDepth: 2,
        eventChainVisitedWorkflowIds: ['emitter-workflow-id'],
      });

      await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(getChildContext()).toEqual(
        expect.objectContaining({
          parentEventChain: {
            eventChainDepth: 2,
            eventChainVisitedWorkflowIds: ['emitter-workflow-id', 'parent-workflow-id'],
          },
        })
      );
    });
  });

  describe('resume execution (reads child from ES)', () => {
    const waitState = {
      workflowId: 'child-workflow-id',
      executionId: 'child-exec-1',
      startedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      mockStepRuntime.getCurrentStepState.mockReturnValue(waitState);
    });

    it('should return completed with the stored workflow output', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
        context: { output: { result: 'done' } },
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result).toEqual({ status: 'completed', output: { result: 'done' } });
      expect(mockExecRepo.getWorkflowExecutionById).toHaveBeenCalledWith('child-exec-1', 'default');
    });

    it('should return completed with last step output when no workflow.output', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
        context: {},
        stepExecutionIds: ['step-1'],
      } as any);

      mockStepRepo.getStepExecutionsByWorkflowExecution.mockResolvedValue([
        {
          id: 'step-1',
          stepId: 'step1',
          spaceId: 'default',
          scopeStack: [],
          outputId: 'output:step-1',
        },
      ] as any);
      mockIoClient.getByIds.mockResolvedValue({
        items: [
          {
            document: { id: 'output:step-1', value: { data: 'from last step' } },
          },
        ],
        missing: [],
      });

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('completed');
      expect(result.output).toEqual({ data: 'from last step' });
    });

    it('should return failed when child workflow failed', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.FAILED,
        error: { type: 'Error', message: 'child failed' },
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('child failed');
    });

    it('should keep the error type of a failed child workflow', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.FAILED,
        error: { type: 'NonRetryableError', message: 'process is gone' },
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error).toMatchObject({ type: 'NonRetryableError', message: 'process is gone' });
    });

    it('should return failed when child workflow is cancelled', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.CANCELLED,
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toContain('cancelled');
    });

    it('should return failed when child workflow timed out', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.TIMED_OUT,
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toContain('timed_out');
    });

    it('names the failing step and its error when the child timed out', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.TIMED_OUT,
        stepExecutionIds: ['step-1', 'step-2'],
      } as any);

      mockStepRepo.getStepExecutionsByWorkflowExecution.mockResolvedValue([
        {
          id: 'step-1',
          stepId: 'sampling',
          stepType: 'esql',
          status: ExecutionStatus.COMPLETED,
          globalExecutionIndex: 0,
        },
        {
          id: 'step-2',
          stepId: 'long_wait',
          stepType: 'wait',
          status: ExecutionStatus.FAILED,
          error: { type: 'TimeoutError', message: 'Failed due to workflow timeout' },
          globalExecutionIndex: 1,
        },
      ] as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe(
        "Sub-workflow execution timed_out at step 'long_wait' (wait): Failed due to workflow timeout"
      );
    });

    it('falls back to plain timed_out when no child step carries an error or is running', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.TIMED_OUT,
        stepExecutionIds: ['step-1'],
      } as any);

      mockStepRepo.getStepExecutionsByWorkflowExecution.mockResolvedValue([
        {
          id: 'step-1',
          stepId: 'sampling',
          status: ExecutionStatus.COMPLETED,
          globalExecutionIndex: 0,
        },
      ] as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('Sub-workflow execution timed_out');
    });

    it('surfaces cancellationReason for a skipped child', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.SKIPPED,
        cancellationReason: 'Skipped due to existing non-terminal scheduled execution',
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe(
        'Sub-workflow execution skipped: Skipped due to existing non-terminal scheduled execution'
      );
    });

    it('prefers the child error object over status/cancellationReason when present', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.TIMED_OUT,
        cancellationReason: 'some reason',
        error: { type: 'Error', message: 'real child error' },
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('real child error');
      expect(mockStepRepo.getStepExecutionsByWorkflowExecution).not.toHaveBeenCalled();
    });

    it('does not fail the parent step if reading child steps throws during enrichment', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.TIMED_OUT,
        stepExecutionIds: ['step-1'],
      } as any);
      mockStepRepo.getStepExecutionsByWorkflowExecution.mockRejectedValue(new Error('mget down'));

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('Sub-workflow execution timed_out');
    });

    it('should return waiting when child is not terminal (e.g. parent resume before child completes)', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.RUNNING,
      } as any);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result).toEqual({ status: 'waiting' });
    });

    it('should return failed when child execution not found', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue(null);

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toContain('not found');
    });

    it('should return failed when getWorkflowExecutionById throws', async () => {
      mockExecRepo.getWorkflowExecutionById.mockRejectedValue(new Error('ES unavailable'));

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('failed');
      expect(result.error!.message).toBe('ES unavailable');
    });
  });

  describe('resume()', () => {
    it('should return completed when wait state exists and child completed in ES', async () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({
        workflowId: 'child-workflow-id',
        executionId: 'child-exec-1',
        startedAt: '2024-01-01T00:00:00Z',
      });

      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
        context: { output: { result: 'done' } },
      } as any);

      const result = await strategy.resume('default');

      expect(result).toEqual({ status: 'completed', output: { result: 'done' } });
      expect(mockEngine.executeWorkflow).not.toHaveBeenCalled();
    });

    it('should return waiting when child is still non-terminal on resume()', async () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({
        workflowId: 'child-workflow-id',
        executionId: 'child-exec-1',
        startedAt: '2024-01-01T00:00:00Z',
      });

      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.WAITING,
      } as any);

      const result = await strategy.resume('default');

      expect(result).toEqual({ status: 'waiting' });
    });

    it('should return failed when no wait state', async () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue(undefined);

      const result = await strategy.resume('default');

      expect(result.status).toBe('failed');
      expect(result.error?.message).toContain('Cannot resume');
      expect(mockExecRepo.getWorkflowExecutionById).not.toHaveBeenCalled();
    });

    it('should return failed when state has no executionId', async () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({ workflowId: 'w1' });

      const result = await strategy.resume('default');

      expect(result.status).toBe('failed');
      expect(result.error?.message).toContain('Cannot resume');
      expect(mockExecRepo.getWorkflowExecutionById).not.toHaveBeenCalled();
    });
  });

  describe('canResume()', () => {
    it('returns true when step state has executionId', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({
        workflowId: 'w1',
        executionId: 'exec-123',
        startedAt: '2024-01-01T00:00:00Z',
      });

      expect(strategy.canResume()).toBe(true);
    });

    it('returns false when step state is undefined', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue(undefined);

      expect(strategy.canResume()).toBe(false);
    });

    it('returns false when step state has no executionId', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({ workflowId: 'w1' });

      expect(strategy.canResume()).toBe(false);
    });
  });

  describe('getExecutionIdForCancel()', () => {
    it('returns executionId when step state has it', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({
        workflowId: 'w1',
        executionId: 'exec-456',
        startedAt: '2024-01-01T00:00:00Z',
      });

      expect(strategy.getExecutionIdForCancel()).toBe('exec-456');
    });

    it('returns undefined when step state is undefined', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue(undefined);

      expect(strategy.getExecutionIdForCancel()).toBeUndefined();
    });

    it('returns undefined when step state has no executionId', () => {
      mockStepRuntime.getCurrentStepState.mockReturnValue({});

      expect(strategy.getExecutionIdForCancel()).toBeUndefined();
    });
  });

  describe('cancellation during initial execution', () => {
    it('should skip tryEnterWaitUntil on initial execution when aborted', async () => {
      mockStepRuntime.abortController.abort();

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('cancelled');
      expect(mockStepRuntime.setCurrentStepState).toHaveBeenCalledWith(
        expect.objectContaining({ executionId: 'child-exec-1' })
      );
      expect(mockStepRuntime.tryEnterWaitUntil).not.toHaveBeenCalled();
    });
  });

  describe('output extraction from step executions', () => {
    const waitState = {
      workflowId: 'child-workflow-id',
      executionId: 'child-exec-1',
      startedAt: '2024-01-01T00:00:00Z',
    };

    beforeEach(() => {
      mockStepRuntime.getCurrentStepState.mockReturnValue(waitState);
    });

    it('should return the last step output at top level', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
        context: {},
        stepExecutionIds: ['step-exec-1', 'step-exec-2'],
      } as any);

      mockStepRepo.getStepExecutionsByWorkflowExecution.mockResolvedValue([
        {
          id: 'step-exec-1',
          stepId: 'step1',
          spaceId: 'default',
          scopeStack: [],
          outputId: 'output:step-exec-1',
        },
        {
          id: 'step-exec-2',
          stepId: 'step2',
          spaceId: 'default',
          scopeStack: [],
          outputId: 'output:step-exec-2',
        },
      ] as any);
      mockIoClient.getByIds.mockResolvedValue({
        items: [
          { document: { id: 'output:step-exec-1', value: { first: true } } },
          { document: { id: 'output:step-exec-2', value: { second: true } } },
        ],
        missing: [],
      });

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('completed');
      expect(result.output).toEqual({ second: true });
    });

    it('should recurse into children of the last top-level step', async () => {
      mockExecRepo.getWorkflowExecutionById.mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
        context: {},
        stepExecutionIds: ['step-exec-1', 'step-exec-2', 'step-exec-3'],
      } as any);

      mockStepRepo.getStepExecutionsByWorkflowExecution.mockResolvedValue([
        {
          id: 'step-exec-1',
          stepId: 'step1',
          spaceId: 'default',
          scopeStack: [],
          outputId: 'output:step-exec-1',
        },
        {
          id: 'step-exec-2',
          stepId: 'step2',
          spaceId: 'default',
          scopeStack: [],
        },
        {
          id: 'step-exec-3',
          stepId: 'child-step',
          spaceId: 'default',
          scopeStack: [{ stepId: 'step2' }],
          outputId: 'output:step-exec-3',
        },
      ] as any);
      mockIoClient.getByIds.mockResolvedValue({
        items: [
          { document: { id: 'output:step-exec-1', value: { top: true } } },
          { document: { id: 'output:step-exec-3', value: { nested: true } } },
        ],
        missing: [],
      });

      const result = await strategy.execute(
        createMockWorkflow(),
        {},
        'default',
        mockRequest,
        0,
        false,
        'sync-step-1'
      );

      expect(result.status).toBe('completed');
      expect(result.output).toEqual([{ nested: true }]);
    });
  });
});
