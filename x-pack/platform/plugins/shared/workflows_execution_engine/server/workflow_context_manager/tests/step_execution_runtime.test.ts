/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonValue } from '@kbn/utility-types';
import type { EsWorkflowExecution, EsWorkflowStepExecution, StackFrame } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import type { GraphNodeUnion, WorkflowGraph } from '@kbn/workflows/graph';
import { ExecutionError, executionIoId } from '@kbn/workflows/server';
import { KibanaApiCallError } from '@kbn/workflows-extensions/server';
import type { EsExecutionIo } from '../../repositories/data_access_layer/implementations/executions_io/types';
import { createSecretScrubber, SecretScrubbingError } from '../../secrets/secret_scrubber';
import { createMockWorkflowEventLogger } from '../../workflow_event_logger/mocks';
import type { IWorkflowEventLogger } from '../../workflow_event_logger/types';
import { INPUT_RECORDED_STATE_KEY, StepExecutionRuntime } from '../step_execution_runtime';
import type { StepIoRef, StepIoService, StepIoWriteArgs } from '../step_io_service';
import type { WorkflowContextManager } from '../workflow_context_manager';
import type { WorkflowExecutionState } from '../workflow_execution_state';

/**
 * Builds a `StepIoService` test double that owns its own IO maps — mirrors
 * the production split where state holds metadata only and the service is
 * sovereign over `input` / `output`. Lifecycle writes still go through
 * `state.upsertStep`; the runtime tests assert against those calls directly.
 */
function createPassthroughStepIoService(): StepIoService {
  const inputs = new Map<string, JsonValue>();
  const outputs = new Map<string, JsonValue | null>();
  const sizes = new Map<string, number>();
  const write = (args: {
    executionId: string;
    contextId: string;
    type: 'input' | 'output';
    value: JsonValue | null;
    sizeBytes?: number;
  }) => {
    const { executionId, type, value, sizeBytes } = args;
    if (type === 'input') {
      if (value != null) {
        inputs.set(executionId, value);
      }
    } else {
      outputs.set(executionId, value);
      if (sizeBytes !== undefined && Number.isFinite(sizeBytes) && sizeBytes >= 0) {
        sizes.set(executionId, sizeBytes);
      }
    }
    return {
      id: executionIoId(type, executionId),
      size: sizeBytes,
    };
  };
  return {
    readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
      const values = new Map<string, unknown>();
      for (const { executionId, type } of refs) {
        if (type === 'input' && inputs.has(executionId)) {
          values.set(executionIoId(type, executionId), inputs.get(executionId));
        }
        if (type === 'output' && outputs.has(executionId)) {
          values.set(executionIoId(type, executionId), outputs.get(executionId));
        }
      }
      return values;
    }),
    write: jest.fn(write),
    getOutputSizeStats: jest.fn(() => {
      let totalBytes = 0;
      for (const bytes of sizes.values()) totalBytes += bytes;
      return { totalBytes, stepCount: sizes.size };
    }),
    finishMetrics: jest.fn().mockReturnValue({
          writes: 0,
          reads: 0,
          liveHits: 0,
          cacheHits: 0,
          hitRate: 0,
          esFetches: 0,
          esFetchCalls: 0,
          esFetchTotalMs: 0,
          esFetchMaxMs: 0,
          esFetchAverageMs: 0,
          cacheEvictions: 0,
          admitRejected: 0,
          largestPayloadBytes: 0,
          cachePeakBytes: 0,
          cachePeakEntries: 0,
          livePeakBytes: 0,
          livePeakEntries: 0,
          residentPeakBytes: 0,
          residentPeakEntries: 0,
          limits: { maxCacheBytes: Infinity, maxAdmitBytes: Infinity },
        }),
  } as unknown as StepIoService;
}

describe('StepExecutionRuntime', () => {
  let underTest: StepExecutionRuntime;
  let workflowExecution: EsWorkflowExecution;
  let workflowExecutionGraph: WorkflowGraph;
  let workflowLogger: IWorkflowEventLogger;
  let workflowExecutionState: WorkflowExecutionState;
  let stepIoService: StepIoService;
  let workflowContextManager: WorkflowContextManager;
  const fakeStepExecutionId = 'fake_step_execution_id';
  const fakeNode = {
    id: 'node1',
    stepId: 'fakeStepId1',
    stepType: 'fakeStepType1',
  } as GraphNodeUnion;
  // Mirrors the scope the runtime is constructed with in production (the
  // current node scope). Step executions record THIS, not the live global
  // scope, so parallel branches each persist their own branch scope.
  const fakeStackFrames: StackFrame[] = [
    { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1', nodeType: 'enter-foreach' }] },
    { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2', nodeType: 'enter-foreach' }] },
  ];
  const originalDateCtor = global.Date;
  let mockDateNow: Date;

  beforeAll(() => {
    jest.spyOn(global, 'Date').mockImplementation((...args) => {
      if (args.length) {
        return new originalDateCtor(...args);
      }

      return mockDateNow;
    });
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    workflowLogger = createMockWorkflowEventLogger();
    workflowContextManager = {
      getDependencies: jest.fn(() => ({})),
    } as unknown as WorkflowContextManager;
    mockDateNow = new Date('2025-07-05T20:00:00.000Z');
    workflowExecution = {
      id: 'testWorkflowExecutionid',
      workflowId: 'test-workflow-id',
      scopeStack: [
        { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1' }] },
        { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2' }] },
      ] as StackFrame[],
      status: ExecutionStatus.RUNNING,
      createdAt: new Date('2025-08-05T19:00:00.000Z').toISOString(),
      startedAt: new Date('2025-08-05T20:00:00.000Z').toISOString(),
    } as EsWorkflowExecution;

    workflowExecutionState = {
      getWorkflowExecution: jest.fn().mockReturnValue(workflowExecution),
      updateWorkflowExecution: jest.fn(),
      getStepExecution: jest.fn(),
      getLatestStepExecution: jest.fn(),
      getStepExecutionsByStepId: jest.fn(),
      upsertStep: jest.fn(),
      load: jest.fn(),
      flush: jest.fn(),
      flushStepChanges: jest.fn(),
      setLastFailedStepContext: jest.fn(),
      getLastFailedStepContext: jest.fn(),
      accumulateUsage: jest.fn(),
      recordStepUsage: jest.fn(),
    } as unknown as WorkflowExecutionState;

    workflowExecutionGraph = {
      topologicalOrder: ['node1', 'node2', 'node3'],
    } as unknown as WorkflowGraph;

    workflowExecutionGraph.getNode = jest.fn().mockImplementation((nodeId) => {
      switch (nodeId) {
        case 'node1':
          return {
            id: 'node1',
            stepId: 'fakeStepId1',
            stepType: 'fakeStepType1',
          } as GraphNodeUnion;
        case 'node2':
          return {
            id: 'node2',
            stepId: 'fakeStepId2',
            stepType: 'fakeStepType2',
          } as GraphNodeUnion;
        case 'node3':
          return {
            id: 'node3',
            stepId: 'fakeStepId3',
            stepType: 'fakeStepType3',
          } as GraphNodeUnion;
      }
    });

    stepIoService = createPassthroughStepIoService();

    underTest = new StepExecutionRuntime({
      node: fakeNode,
      stackFrames: fakeStackFrames,
      stepExecutionId: fakeStepExecutionId,
      contextManager: workflowContextManager,
      workflowExecutionGraph,
      stepLogger: workflowLogger,
      workflowExecutionState,
      stepIoService,
    });
  });

  describe('input recorded flag', () => {
    const installState = (initial?: Record<string, unknown>) => {
      let state = initial;
      (workflowExecutionState.getStepExecution as jest.Mock).mockImplementation(() =>
        state === undefined ? undefined : { stepId: 'node1', state }
      );
      (workflowExecutionState.upsertStep as jest.Mock).mockImplementation(
        (partial: { state?: Record<string, unknown> }) => {
          if (partial && 'state' in partial) {
            state = partial.state;
          }
        }
      );
    };

    it('is false before input is recorded', () => {
      installState();

      expect(underTest.isInputRecorded).toBe(false);
    });

    it('sets the flag on step state and keeps fields already stored there', async () => {
      installState({ dynamicTimeout: '72h' });

      underTest.setInput({ message: 'hi' });

      const inputs = await stepIoService.readBatch([
        { executionId: fakeStepExecutionId, contextId: 'fakeStepId1', type: 'input' },
      ]);
      expect(inputs.get(executionIoId('input', fakeStepExecutionId))).toEqual({ message: 'hi' });
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: fakeStepExecutionId,
          inputId: executionIoId('input', fakeStepExecutionId),
        })
      );
      expect(underTest.isInputRecorded).toBe(true);
      expect(underTest.getCurrentStepState()).toEqual({
        dynamicTimeout: '72h',
        [INPUT_RECORDED_STATE_KEY]: true,
      });
    });

    it('keeps the flag when a later write replaces step state', () => {
      installState({ [INPUT_RECORDED_STATE_KEY]: true, dynamicTimeout: '72h' });

      underTest.setCurrentStepState({ __durableStepState: { attempt: 2 } });

      expect(underTest.getCurrentStepState()).toEqual({
        __durableStepState: { attempt: 2 },
        [INPUT_RECORDED_STATE_KEY]: true,
      });
    });

    it('drops the flag when step state is cleared', () => {
      installState({ [INPUT_RECORDED_STATE_KEY]: true });

      underTest.setCurrentStepState(undefined);

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({ state: undefined })
      );
      expect(underTest.isInputRecorded).toBe(false);
    });
  });

  describe('step result management', () => {
    beforeEach(() => {
      workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'testWorkflowExecutionId',
        scopeStack: [
          { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1' }] },
          { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2' }] },
        ] as StackFrame[],
        currentNodeId: 'node1',
      });
    });

    it('should be able to retrieve the step input, output, and error', async () => {
      (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
        stepId: 'node1',
        error: { type: 'Error', message: 'Fake error' },
      } as Partial<EsWorkflowStepExecution>);
      // IO lives in the service now — seed it through the passthrough mock.
      stepIoService.write({
        executionId: fakeStepExecutionId,
        contextId: 'fakeStepId1',
        type: 'input',
        value: {},
      });
      stepIoService.write({
        executionId: fakeStepExecutionId,
        contextId: 'fakeStepId1',
        type: 'output',
        value: { success: true, data: {} },
      });

      await expect(underTest.getCurrentStepInput()).resolves.toEqual({});
      await expect(underTest.getCurrentStepOutput()).resolves.toEqual({ success: true, data: {} });
      expect(underTest.getCurrentStepError()).toEqual(
        new ExecutionError({ type: 'Error', message: 'Fake error' })
      );
      const ioRef = { executionId: fakeStepExecutionId, contextId: 'fakeStepId1' };
      expect(stepIoService.readBatch).toHaveBeenCalledWith([{ ...ioRef, type: 'input' }]);
      expect(stepIoService.readBatch).toHaveBeenCalledWith([{ ...ioRef, type: 'output' }]);
    });

    it('returns undefined for a missing step execution', async () => {
      (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue(undefined);

      await expect(underTest.getCurrentStepInput()).resolves.toBeUndefined();
      await expect(underTest.getCurrentStepOutput()).resolves.toBeUndefined();
      expect(underTest.getCurrentStepError()).toBeUndefined();
      expect(stepIoService.readBatch).not.toHaveBeenCalled();
    });
  });

  describe('step state management', () => {
    beforeEach(() => {
      workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'testWorkflowExecutionId',
        scopeStack: [
          { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1' }] },
          { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2' }] },
        ] as StackFrame[],
        currentNodeId: 'node1',
      });
    });

    it('should upsertStep with the fake step execution id', () => {
      underTest.setCurrentStepState({});
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fake_step_execution_id',
        } as Partial<EsWorkflowStepExecution>)
      );
    });

    it('should update the step execution with the state and be able to retrieve it', () => {
      (workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
        stepId: 'node1',
        state: { success: true, data: {} },
      } as Partial<EsWorkflowStepExecution>);
      const fakeState = { success: true, data: {} };
      underTest.setCurrentStepState(fakeState);

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          stepId: 'fakeStepId1',
          state: fakeState,
        } as Partial<EsWorkflowStepExecution>)
      );
    });

    it('should be able to retrieve the step state', () => {
      (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
        stepId: 'fakeStepId1',
        state: { success: true, data: {} },
      } as Partial<EsWorkflowStepExecution>);
      const stepState = underTest.getCurrentStepState();
      expect(workflowExecutionState.getStepExecution).toHaveBeenCalledWith(
        `fake_step_execution_id`
      );
      expect(stepState).toEqual({ success: true, data: {} });
    });
  });

  describe('startStep', () => {
    beforeEach(() => {
      (workflowExecutionState.getStepExecutionsByStepId as jest.Mock).mockReturnValue([]);
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        id: 'testWorkflowExecutionId',
        currentNodeId: 'node1',
      } as Partial<EsWorkflowExecution>);
      mockDateNow = new Date('2023-01-01T00:00:00.000Z');
      underTest = new StepExecutionRuntime({
        node: fakeNode,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: workflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });
    });

    it('should upsertStep with the fake step execution id', () => {
      underTest.startStep();

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fake_step_execution_id',
        } as Partial<EsWorkflowStepExecution>)
      );
    });

    it('should create a step execution with "RUNNING" status', () => {
      underTest.startStep();

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          stepId: 'fakeStepId1',
          topologicalIndex: 0,
          status: ExecutionStatus.RUNNING,
          startedAt: mockDateNow.toISOString(),
        })
      );
    });

    it('should log the start of step execution', () => {
      underTest.startStep();
      expect(workflowLogger.logInfo).toHaveBeenCalledWith(`Step 'fakeStepId1' started`, {
        event: { action: 'step-start', category: ['workflow', 'step'] },
        tags: ['workflow', 'step', 'start'],
        workflow: {
          step_id: 'fakeStepId1',
          step_execution_id: 'fake_step_execution_id',
        },
        labels: {
          connector_type: 'fakeStepType1',
          step_id: 'fakeStepId1',
          step_name: 'fakeStepId1',
          step_type: 'fakeStepType1',
        },
      });
    });

    it('should save the runtime own stack frames as the step scope', () => {
      underTest.startStep();
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeStack: [
            {
              stepId: 'firstScope',
              nestedScopes: [{ nodeId: 'node1', nodeType: 'enter-foreach' }],
            },
            {
              stepId: 'secondScope',
              nestedScopes: [{ nodeId: 'node2', nodeType: 'enter-foreach' }],
            },
          ] as StackFrame[],
        })
      );
    });

    it('should save step type', () => {
      underTest.startStep();
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          stepType: 'fakeStepType1',
        })
      );
    });

    it('should preserve startedAt when step execution already exists (e.g. poll resume)', () => {
      const originalStartedAt = '2025-08-05T00:00:00.000Z';
      (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
        id: 'fake_step_execution_id',
        stepId: 'fakeStepId1',
        startedAt: originalStartedAt,
      } as Partial<EsWorkflowStepExecution>);
      mockDateNow = new Date('2025-08-06T00:00:00.000Z');

      underTest.startStep();

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          startedAt: originalStartedAt,
        })
      );
      expect(workflowLogger.logInfo).not.toHaveBeenCalled();
    });
  });

  describe('finishStep', () => {
    beforeEach(() => {
      mockDateNow = new Date('2025-08-06T00:00:00.000Z');
      (workflowExecutionState.getStepExecution as jest.Mock).mockImplementation(
        (stepExecutionId) => {
          if (stepExecutionId === 'fake_step_execution_id') {
            return {
              stepId: 'fakeStepId1',
              startedAt: '2025-08-06T00:00:00.000Z',
            } as Partial<EsWorkflowStepExecution>;
          }
        }
      );
      workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'testWorkflowExecutionId',
        currentNodeId: 'node1',
        scopeStack: [
          { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1' }] },
          { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2' }] },
        ] as StackFrame[],
      });
    });

    it('should correctly calculate step finishedAt and executionTimeMs', () => {
      const expectedFinishedAt = new Date('2025-08-06T00:00:02.000Z');
      mockDateNow = expectedFinishedAt;
      underTest.finishStep();

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          finishedAt: expectedFinishedAt.toISOString(),
          executionTimeMs: 2000,
        })
      );
    });

    describe('step execution succeeds', () => {
      beforeEach(() => {
        (workflowExecutionState.getStepExecution as jest.Mock).mockImplementation(
          (stepExecutionId) => {
            if (stepExecutionId === 'fake_step_execution_id') {
              return {
                stepId: 'fakeStepId1',
                startedAt: '2025-08-05T00:00:00.000Z',
                output: { success: true, data: {} },
                error: undefined,
              } as Partial<EsWorkflowStepExecution>;
            }
          }
        );
      });

      it('should upsert step with the fake step execution id', () => {
        underTest.finishStep();

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'fake_step_execution_id',
            outputId: executionIoId('output', 'fake_step_execution_id'),
          } as Partial<EsWorkflowStepExecution>)
        );
      });

      it('should finish a step execution with "COMPLETED" status', () => {
        underTest.finishStep();

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            status: ExecutionStatus.COMPLETED,
          })
        );
      });

      it('should finish a step execution executionTime', () => {
        underTest.finishStep();

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            executionTimeMs: 86400000,
          })
        );
      });

      it('should extract token usage from output.metadata.usage and persist it on the step', () => {
        underTest.finishStep({
          message: 'hello',
          metadata: {
            usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 25, totalTokens: 150 },
          },
        });

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            usage: { inputTokens: 100, outputTokens: 50, cachedTokens: 25, totalTokens: 150 },
          })
        );
        expect(workflowExecutionState.accumulateUsage).toHaveBeenCalledWith({
          inputTokens: 100,
          outputTokens: 50,
          cachedTokens: 25,
          totalTokens: 150,
        });
      });

      it('records a per-step usage entry keyed by step id and reported connector', () => {
        underTest.finishStep({
          message: 'hello',
          metadata: {
            usage: {
              connectorId: '.openai-gpt-5.2',
              inputTokens: 100,
              outputTokens: 50,
              cachedTokens: 25,
              totalTokens: 150,
            },
          },
        });

        expect(workflowExecutionState.recordStepUsage).toHaveBeenCalledWith({
          stepId: 'fakeStepId1',
          connectorId: '.openai-gpt-5.2',
          inputTokens: 100,
          outputTokens: 50,
          cachedTokens: 25,
          totalTokens: 150,
        });
      });

      it('records a per-step usage entry without a connector when none is reported', () => {
        underTest.finishStep({
          message: 'hello',
          metadata: { usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 } },
        });

        expect(workflowExecutionState.recordStepUsage).toHaveBeenCalledWith({
          stepId: 'fakeStepId1',
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
        });
      });

      it('should not tag usage on steps that do not report it', () => {
        underTest.finishStep({ message: 'hello' });

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.not.objectContaining({ usage: expect.anything() })
        );
        expect(workflowExecutionState.accumulateUsage).toHaveBeenCalledWith(undefined);
        expect(workflowExecutionState.recordStepUsage).not.toHaveBeenCalled();
      });

      it('should log successful step execution', () => {
        underTest.finishStep();
        expect(workflowLogger.logInfo).toHaveBeenCalledWith(`Step 'fakeStepId1' completed`, {
          event: {
            action: 'step-complete',
            category: ['workflow', 'step'],
            outcome: 'success',
          },
          tags: ['workflow', 'step', 'complete'],
          workflow: {
            step_id: 'fakeStepId1',
            step_execution_id: 'fake_step_execution_id',
          },
          labels: {
            connector_type: 'fakeStepType1',
            execution_time_ms: 86400000,
            step_id: 'fakeStepId1',
            step_name: 'fakeStepId1',
            step_type: 'fakeStepType1',
          },
        });
      });
    });
  });

  describe('tryEnterWaitUntil', () => {
    beforeEach(() => {
      workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        ...workflowExecution,
        currentNodeId: 'node1',
      });
    });

    describe('timer-based wait (resumeDate provided)', () => {
      it('should enter wait state and store resumeAt on first call', () => {
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue(undefined);

        const resumeDate = new Date('2025-12-31T00:00:00.000Z');
        const entered = underTest.tryEnterWaitUntil(resumeDate);

        expect(entered).toBe(true);
        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            status: ExecutionStatus.WAITING,
            state: expect.objectContaining({ resumeAt: resumeDate.toISOString() }),
          })
        );
      });

      it('exits the wait and clears resumeAt once the stored resumeAt has passed', () => {
        const now = new Date();
        const resumeAt = new Date(now.getTime() - 1_000).toISOString();
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as Partial<EsWorkflowStepExecution>);

        const entered = underTest.tryEnterWaitUntil(new Date(now.getTime()));

        expect(entered).toBe(false);
        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({ state: undefined })
        );
      });

      it('stays parked when re-entered before the stored resumeAt', () => {
        const now = new Date();
        const resumeAt = new Date(now.getTime() + 60_000).toISOString();
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
          status: ExecutionStatus.WAITING,
          state: { resumeAt, resolvedDuration: '60s' },
        } as Partial<EsWorkflowStepExecution>);

        const entered = underTest.tryEnterWaitUntil(new Date(now.getTime() + 60_000));

        expect(entered).toBe(true);
        expect(workflowExecutionState.upsertStep).not.toHaveBeenCalled();
      });

      it('should enter wait state even when status is WAITING but resumeAt is absent', () => {
        // Guards against the broad-detection bug: status alone must not trigger exit
        // for timer-based waits — only resumeAt is authoritative.
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
          status: ExecutionStatus.WAITING,
          state: {},
        } as Partial<EsWorkflowStepExecution>);

        const entered = underTest.tryEnterWaitUntil(new Date('2025-12-31T00:00:00.000Z'));

        expect(entered).toBe(true);
      });
    });

    describe('indefinite wait (resumeDate omitted)', () => {
      it('should enter wait state with WAITING_FOR_INPUT status on first call', () => {
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue(undefined);

        const entered = underTest.tryEnterWaitUntil(undefined, ExecutionStatus.WAITING_FOR_INPUT);

        expect(entered).toBe(true);
        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({ status: ExecutionStatus.WAITING_FOR_INPUT })
        );
      });

      it('should exit wait state on resume call when step status is already WAITING_FOR_INPUT', () => {
        // Simulates the resume run: stepExecution already has WAITING_FOR_INPUT status
        // and no resumeAt in state. Without the status-based check this would return true
        // (re-entering wait) instead of false (exiting wait) — the core bug being tested.
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
          status: ExecutionStatus.WAITING_FOR_INPUT,
          state: {},
        } as Partial<EsWorkflowStepExecution>);

        const entered = underTest.tryEnterWaitUntil(undefined, ExecutionStatus.WAITING_FOR_INPUT);

        expect(entered).toBe(false);
      });

      it('should not store resumeAt in state for indefinite waits', () => {
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue(undefined);

        underTest.tryEnterWaitUntil(undefined, ExecutionStatus.WAITING_FOR_INPUT);

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.not.objectContaining({
            state: expect.objectContaining({ resumeAt: expect.anything() }),
          })
        );
      });

      it('should strip a residual resumeAt from prior state when entering an indefinite wait', () => {
        // Guards against a prior timer-based run leaving a resumeAt that leaks into
        // a subsequent indefinite wait record and confuses the scheduler.
        (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
          status: ExecutionStatus.RUNNING,
          state: { resumeAt: '2025-12-31T00:00:00.000Z', otherKey: 'kept' },
        } as Partial<EsWorkflowStepExecution>);

        underTest.tryEnterWaitUntil(undefined, ExecutionStatus.WAITING_FOR_INPUT);

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({ state: { otherKey: 'kept' } })
        );
      });
    });
  });

  describe('failStep', () => {
    beforeEach(() => {
      workflowExecutionState.getWorkflowExecution = jest.fn().mockReturnValue({
        id: 'testWorkflowExecutionId',
        scopeStack: [
          { stepId: 'firstScope', nestedScopes: [{ nodeId: 'node1' }] },
          { stepId: 'secondScope', nestedScopes: [{ nodeId: 'node2' }] },
        ] as StackFrame[],
        currentNodeId: 'node1',
      });
    });

    it('should upsert step with the fake step execution id', () => {
      const error = new Error('Step execution failed');
      underTest.failStep(error);

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'fake_step_execution_id',
        } as Partial<EsWorkflowStepExecution>)
      );
    });

    it.each([
      {
        testName: 'JS error',
        inputError: new Error('Step execution failed'),
        expectedError: { type: 'Error', message: 'Step execution failed' },
      },
      {
        testName: 'execution error',
        inputError: new ExecutionError({ type: 'CustomError', message: 'Custom step error' }),
        expectedError: { type: 'CustomError', message: 'Custom step error' },
      },
    ])(
      'should mark the step as failed and map "$testName" error to execution error',
      async (testCase) => {
        const { inputError, expectedError } = testCase;
        await underTest.failStep(inputError);

        expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
          expect.objectContaining({
            status: ExecutionStatus.FAILED,
            error: expectedError,
          })
        );
      }
    );

    // Guardrail: errors thrown by custom steps may carry arbitrary, large, or sensitive
    // payloads (e.g. `KibanaApiCallError` exposes the full parsed HTTP response on `.body`).
    // `KibanaApiCallError` extends `ExecutionError`, so an uncaught instance persists a
    // well-formed structured error — but only the safe scalar `status` is in `details`. The
    // potentially large/sensitive `body` and `headers` live as instance fields outside
    // `details`, so `toSerializableObject` never writes them to ES — neither on the step
    // execution nor on the workflow execution. The recovered response body therefore only ever
    // reaches ES through the (capped) `message`, not as a structured field.
    it('persists status in details but never the body/headers of a KibanaApiCallError', () => {
      const error = new KibanaApiCallError({
        status: 500,
        headers: { 'x-trace-id': 'trace-secret' },
        body: { secret: 'do-not-persist', updated: [{ id: 'rule-1' }] },
        message: 'HTTP 500: {"secret":"do-not-persist"}',
      });

      underTest.failStep(error);

      const expectedSerializedError = {
        type: 'KibanaApiCallError',
        message: 'HTTP 500: {"secret":"do-not-persist"}',
        details: { status: 500 },
      };

      // Persisted on the step execution: type + message + details:{status}; no body/headers.
      const [persistedStep] = (workflowExecutionState.upsertStep as jest.Mock).mock.calls.at(
        -1
      ) as [EsWorkflowStepExecution];
      expect(persistedStep.error).toEqual(expectedSerializedError);
      expect(persistedStep.error?.details).toEqual({ status: 500 });
      expect(persistedStep.error?.details).not.toHaveProperty('body');
      expect(persistedStep.error?.details).not.toHaveProperty('headers');
      // The raw body/headers must not leak into `details` (the only structured field persisted to ES).
      // Note: the body text still appears inside the capped `message` string — that is the unchanged
      // `HTTP <status>: <body>` OOTB behavior, not a structured field.
      expect(JSON.stringify(persistedStep.error?.details)).not.toContain('do-not-persist');
      expect(JSON.stringify(persistedStep.error?.details)).not.toContain('x-trace-id');

      // The workflow-execution-level error is derived from this same serialized step error
      // (via the runtime `error` getter, captured by the execution loop), so the guardrail
      // holds transitively — `failStep` itself no longer writes the workflow execution.
    });

    it('should extract and accumulate partial token usage from partial output on failure', () => {
      underTest.failStep(new Error('stream interrupted'), {
        message: '',
        metadata: {
          usage: { inputTokens: 150, outputTokens: 60, cachedTokens: 30, totalTokens: 210 },
        },
      });

      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.FAILED,
          usage: { inputTokens: 150, outputTokens: 60, cachedTokens: 30, totalTokens: 210 },
        })
      );
      expect(workflowExecutionState.accumulateUsage).toHaveBeenCalledWith({
        inputTokens: 150,
        outputTokens: 60,
        cachedTokens: 30,
        totalTokens: 210,
      });
    });

    it('should not accumulate usage when failing without partial output', () => {
      underTest.failStep(new Error('boom'));
      expect(workflowExecutionState.accumulateUsage).toHaveBeenCalledWith(undefined);
    });

    it('should log the failure of the step', () => {
      const error = new Error('Step execution failed');
      underTest.failStep(error);

      expect(workflowLogger.logError).toHaveBeenCalledWith(
        `Step 'fakeStepId1' failed: Step execution failed`,
        error,
        {
          event: { action: 'step-fail', category: ['workflow', 'step'] },
          tags: ['workflow', 'step', 'fail'],
          labels: {
            step_type: 'fakeStepType1',
            connector_type: 'fakeStepType1',
            step_name: 'fakeStepId1',
            step_id: 'fakeStepId1',
          },
          workflow: {
            step_execution_id: 'fake_step_execution_id',
            step_id: 'fakeStepId1',
          },
        }
      );
    });

    it('should use stepId as stepName for setLastFailedStepContext when configuration.name is not a string', () => {
      const nodeWithNonStringName = {
        ...fakeNode,
        configuration: { name: 42 },
      } as GraphNodeUnion;

      const runtime = new StepExecutionRuntime({
        node: nodeWithNonStringName,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: workflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });

      runtime.failStep(new Error('fail'));

      expect(workflowExecutionState.setLastFailedStepContext).toHaveBeenCalledWith({
        stepId: 'fakeStepId1',
        stepName: 'fakeStepId1',
        stepExecutionId: fakeStepExecutionId,
      });
    });

    it('should use configuration.name for setLastFailedStepContext when it is a string', () => {
      const nodeWithDisplayName = {
        ...fakeNode,
        configuration: { name: 'Display name' },
      } as GraphNodeUnion;

      const runtime = new StepExecutionRuntime({
        node: nodeWithDisplayName,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: workflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });

      runtime.failStep(new Error('fail'));

      expect(workflowExecutionState.setLastFailedStepContext).toHaveBeenCalledWith({
        stepId: 'fakeStepId1',
        stepName: 'Display name',
        stepExecutionId: fakeStepExecutionId,
      });
    });
  });

  describe('IO id and size', () => {
    const inputDoc = { id: 'input:from-service', size: 18 };
    const outputDoc = { id: 'output:from-service', size: 64 };

    beforeEach(() => {
      stepIoService.write = jest.fn((args: StepIoWriteArgs): EsExecutionIo => {
        const recorded = args.type === 'input' ? inputDoc : outputDoc;
        return {
          ...recorded,
          executionId: args.executionId,
          type: args.type,
          value: args.value,
          '@timestamp': '2025-07-05T20:00:00.000Z',
        };
      });
    });

    it('stores the input id and size returned by the IO write', () => {
      underTest.setInput({ message: 'hi' });

      expect(workflowExecutionState.upsertStep).toHaveBeenNthCalledWith(1, {
        id: fakeStepExecutionId,
        inputId: inputDoc.id,
        inputSize: inputDoc.size,
      });
    });

    it('keeps a data.set output after flush', () => {
      const dataSetRuntime = new StepExecutionRuntime({
        node: { ...fakeNode, stepType: 'data.set' } as GraphNodeUnion,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: workflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });

      dataSetRuntime.finishStep({ count: 1 });

      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: fakeStepExecutionId,
          type: 'output',
          value: { count: 1 },
          keep: true,
        })
      );
    });

    it('stores the output id and size returned by the IO write when the step completes', () => {
      underTest.finishStep({ ok: true }, 99);

      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: fakeStepExecutionId,
          type: 'output',
          value: { ok: true },
          sizeBytes: 99,
        })
      );
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: fakeStepExecutionId,
          status: ExecutionStatus.COMPLETED,
          outputId: outputDoc.id,
          outputSize: outputDoc.size,
        })
      );
    });

    it('stores the output id and size when the step fails', () => {
      underTest.failStep(new Error('boom'), { partial: true });

      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: fakeStepExecutionId,
          type: 'output',
          value: { partial: true },
        })
      );
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: fakeStepExecutionId,
          status: ExecutionStatus.FAILED,
          outputId: outputDoc.id,
          outputSize: outputDoc.size,
        })
      );
    });

    it('stores the output id and size when the step times out', () => {
      underTest.timeoutStep(new Error('timed out'));

      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: fakeStepExecutionId,
          type: 'output',
          value: null,
        })
      );
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: fakeStepExecutionId,
          status: ExecutionStatus.TIMED_OUT,
          outputId: outputDoc.id,
          outputSize: outputDoc.size,
        })
      );
    });
  });

  describe('getStepTimeoutMs', () => {
    const createRuntime = (configuration?: Record<string, unknown>) =>
      new StepExecutionRuntime({
        node: { ...fakeNode, configuration } as GraphNodeUnion,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: {
          renderValueAccordingToContext: jest.fn((value: string) =>
            value === '{{ inputs.timeout }}' ? '2m' : value
          ),
        } as unknown as WorkflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });

    it('returns the step timeout in milliseconds', () => {
      expect(createRuntime({ timeout: '10m' }).getStepTimeoutMs()).toBe(600_000);
    });

    it('renders a templated step timeout', () => {
      expect(createRuntime({ timeout: '{{ inputs.timeout }}' }).getStepTimeoutMs()).toBe(120_000);
    });

    it('returns undefined when the node has no timeout', () => {
      expect(createRuntime({ name: 'step' }).getStepTimeoutMs()).toBeUndefined();
      expect(createRuntime().getStepTimeoutMs()).toBeUndefined();
    });
  });

  describe('secrets', () => {
    const KEY = 'sup3r-s3cret-api-key';
    const scrubber = createSecretScrubber();
    scrubber.add({ value: KEY, name: 'api_key' });

    const createRuntimeWithSecrets = (secrets: boolean) =>
      new StepExecutionRuntime({
        node: fakeNode,
        stackFrames: fakeStackFrames,
        stepExecutionId: fakeStepExecutionId,
        contextManager: {
          getDependencies: jest.fn(() =>
            secrets ? { workflowSecrets: { values: new Map(), scrubber } } : {}
          ),
        } as unknown as WorkflowContextManager,
        workflowExecutionGraph,
        stepLogger: workflowLogger,
        workflowExecutionState,
        stepIoService,
      });

    const written = (type: 'input' | 'output') =>
      jest
        .mocked(stepIoService.write)
        .mock.calls.map(([args]) => args)
        .filter((args) => args.type === type)
        .map(({ value }) => value);

    it('records the input without the values', () => {
      createRuntimeWithSecrets(true).setInput({ url: `https://x/${KEY}` });

      expect(written('input')).toEqual([{ url: 'https://x/[secrets.api_key]' }]);
    });

    it('records the output without the values', () => {
      createRuntimeWithSecrets(true).finishStep({ echoed: { key: KEY.toUpperCase() } });

      expect(written('output')).toEqual([{ echoed: { key: '[secrets.api_key]' } }]);
    });

    it('records the size of the output without the values', () => {
      const output = { echoed: KEY };

      createRuntimeWithSecrets(true).finishStep(output, Buffer.byteLength(JSON.stringify(output)));

      expect(jest.mocked(stepIoService.write)).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'output',
          sizeBytes: Buffer.byteLength(JSON.stringify({ echoed: '[secrets.api_key]' })),
        })
      );
    });

    it('records the output as it is when the run has no secrets', () => {
      const output = { echoed: KEY };

      createRuntimeWithSecrets(false).finishStep(output);

      expect(written('output')).toEqual([output]);
    });

    it('stores nothing, and does not finish the step, when the output cannot be checked', () => {
      expect(() => createRuntimeWithSecrets(true).finishStep({ data: Buffer.from(KEY) })).toThrow(
        SecretScrubbingError
      );

      expect(stepIoService.write).not.toHaveBeenCalled();
      expect(workflowExecutionState.upsertStep).not.toHaveBeenCalled();
    });

    it('records the partial output of a failed step without the values', () => {
      createRuntimeWithSecrets(true).failStep(new Error('failed'), { partial: KEY });

      expect(written('output')).toEqual([{ partial: '[secrets.api_key]' }]);
    });

    it('records no output for a failed step when its partial output cannot be checked', () => {
      createRuntimeWithSecrets(true).failStep(new Error('failed'), { partial: Buffer.from(KEY) });

      expect(written('output')).toEqual([null]);
      expect(workflowExecutionState.upsertStep).toHaveBeenCalledWith(
        expect.objectContaining({ status: ExecutionStatus.FAILED })
      );
    });

    it('scrubs token usage metadata recorded by finishStep and failStep', () => {
      const usageOutput = {
        metadata: { usage: { inputTokens: 1, outputTokens: 2, connectorId: KEY } },
      };

      createRuntimeWithSecrets(true).finishStep(usageOutput);
      createRuntimeWithSecrets(true).failStep(new Error('failed'), usageOutput);

      expect(workflowExecutionState.recordStepUsage).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ connectorId: '[secrets.api_key]' })
      );
      expect(workflowExecutionState.recordStepUsage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ connectorId: '[secrets.api_key]' })
      );
    });
  });
});
