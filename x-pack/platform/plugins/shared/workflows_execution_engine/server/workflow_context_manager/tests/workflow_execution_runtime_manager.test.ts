/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { context, trace, TraceFlags } from '@opentelemetry/api';
import type { Span, SpanContext } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import agent from 'elastic-apm-node';
import * as apmUtils from '@kbn/apm-utils';
import type { CoreStart } from '@kbn/core/server';
import { analyticsServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { JsonValue } from '@kbn/utility-types';
import type {
  EsWorkflowExecution,
  EsWorkflowStepExecution,
  StackFrame,
  WorkflowContext,
  WorkflowExecutionContext,
} from '@kbn/workflows';
import { ExecutionStatus, TerminalExecutionStatuses } from '@kbn/workflows';
import type { GraphNodeUnion } from '@kbn/workflows/graph';
import {
  buildVariableStorageId,
  executionIoId,
  MAIN_VARIABLE_SCOPE,
  variableExecutionIoId,
} from '@kbn/workflows/server';
import type { WorkflowYaml } from '@kbn/workflows/spec/schema';
import { WorkflowExecutionTelemetryEventTypes } from '../../lib/telemetry/events/workflows_execution/types';
import { WorkflowExecutionTelemetryClient } from '../../lib/telemetry/workflow_execution_telemetry_client';
import { createSecretScrubber, SecretScrubbingError } from '../../secrets/secret_scrubber';
import { safeOutputSize } from '../../step/errors';
import type { IWorkflowEventLogger } from '../../workflow_event_logger';
import { buildWorkflowContext } from '../build_workflow_context';
import {
  createWorkflowExecutionCursorTestHarness,
  type WorkflowExecutionCursorTestHarness,
} from '../mocks/workflow_execution_cursor.mock';
import type { StepIoRef, StepIoService, StepIoWriteArgs } from '../step_io_service';
import type { ContextDependencies } from '../types';
import { WorkflowExecutionRuntimeManager } from '../workflow_execution_runtime_manager';
import type { WorkflowExecutionState } from '../workflow_execution_state';
import type { WorkflowRuntimeGraph } from '../workflow_runtime_graph';

/** Minimal Step IO double with variable write/read for directory tests. */
function createVariableAwareStepIoService(): StepIoService {
  const variables = new Map<string, JsonValue | null>();
  const write = (args: StepIoWriteArgs) => {
    const id = executionIoId(args.type, args.executionId);
    if (args.type === 'variable') {
      variables.set(id, args.value);
    }
    return {
      id,
      size: args.sizeBytes,
    };
  };
  return {
    write: jest.fn(write),
    readBatch: jest.fn(async (refs: readonly StepIoRef[]) => {
      const values = new Map<string, unknown>();
      for (const { ioId } of refs) {
        if (variables.has(ioId)) {
          values.set(ioId, variables.get(ioId));
        }
      }
      return values;
    }),
    getOutputSizeStats: jest.fn().mockReturnValue({ totalBytes: 0, stepCount: 0 }),
    flush: jest.fn().mockResolvedValue(undefined),
  } as unknown as StepIoService;
}

jest.mock('../build_workflow_context', () => {
  return {
    ...jest.requireActual('../build_workflow_context'),
    buildWorkflowContext: jest.fn(),
  };
});

jest.mock('@kbn/apm-utils', () => {
  const actual = jest.requireActual('@kbn/apm-utils');
  return {
    ...actual,
    addTransactionLabels: jest.fn(actual.addTransactionLabels),
  };
});
const addTransactionLabelsMock = apmUtils.addTransactionLabels as jest.MockedFunction<
  typeof apmUtils.addTransactionLabels
>;
const buildWorkflowContextMock = buildWorkflowContext as jest.MockedFunction<
  typeof buildWorkflowContext
>;

// Minimal non-recording span carrying a real trace id (same approach as apm_internal.test.ts).
const spanWithTraceId = (traceId: string): Span => {
  const spanContext: SpanContext = {
    traceId,
    spanId: '0000000000000042',
    traceFlags: TraceFlags.SAMPLED,
  };
  return trace.wrapSpanContext(spanContext);
};
describe('WorkflowExecutionRuntimeManager', () => {
  let underTest: WorkflowExecutionRuntimeManager;
  let workflowExecutionCursor: WorkflowExecutionCursorTestHarness;
  let workflowExecution: EsWorkflowExecution;
  let workflowExecutionGraph: WorkflowRuntimeGraph;
  let stepIoService: StepIoService;
  let workflowLogger: IWorkflowEventLogger;
  let workflowExecutionState: WorkflowExecutionState;
  let fakeCoreStart: jest.Mocked<CoreStart>;
  let fakeContextDependencies: jest.Mocked<ContextDependencies>;
  const originalDateCtor = global.Date;
  let mockDateNow: Date;

  beforeAll(() => {
    jest.spyOn(global, 'Date').mockImplementation((...args) => {
      if (args.length) {
        return new originalDateCtor(...args);
      }

      return mockDateNow;
    });
    // The telemetry client parses timestamps, so keep the static parser on the mocked constructor.
    global.Date.parse = originalDateCtor.parse;
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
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

    workflowLogger = {
      logInfo: jest.fn(),
      logWarn: jest.fn(),
      logDebug: jest.fn(),
      logError: jest.fn(),
    } as unknown as IWorkflowEventLogger;

    workflowExecutionState = {
      getWorkflowExecution: jest.fn().mockReturnValue(workflowExecution),
      updateWorkflowExecution: jest.fn((update: Partial<EsWorkflowExecution>) => ({
        ...workflowExecutionState.getWorkflowExecution(),
        ...update,
      })),
      getStepExecution: jest.fn(),
      getLatestStepExecution: jest.fn(),
      getStepExecutionsByStepId: jest.fn(),
      getAllStepExecutions: jest.fn().mockReturnValue([]),
      getDataSetStepExecutions: jest.fn().mockReturnValue([]),
      getDataSetStepExecutionCount: jest.fn().mockReturnValue(0),
      upsertStep: jest.fn(),
      load: jest.fn().mockResolvedValue(undefined),
      flushWorkflowAndSteps: jest.fn().mockResolvedValue(undefined),
    } as unknown as WorkflowExecutionState;

    const topologicalOrder = ['node1', 'node2', 'node3'];
    const graphNodes: Record<string, GraphNodeUnion> = {
      node1: {
        id: 'node1',
        stepId: 'fakeStepId1',
        stepType: 'fakeStepType1',
      } as GraphNodeUnion,
      node2: {
        id: 'node2',
        stepId: 'fakeStepId2',
        stepType: 'fakeStepType2',
      } as GraphNodeUnion,
      node3: {
        id: 'node3',
        stepId: 'fakeStepId3',
        stepType: 'fakeStepType3',
      } as GraphNodeUnion,
    };
    workflowExecutionGraph = {
      topologicalOrder,
      nodeAfter: jest.fn().mockImplementation((nodeId: string | undefined) => {
        const index = topologicalOrder.findIndex((id) => id === nodeId);
        if (index >= 0 && index < topologicalOrder.length - 1) {
          return graphNodes[topologicalOrder[index + 1]];
        }
        return undefined;
      }),
      getNode: jest.fn().mockImplementation((nodeId: string) => graphNodes[nodeId]),
      getNodeStack: jest.fn().mockReturnValue({ stackFrames: [] }),
      getInnerStepIds: jest.fn().mockReturnValue(new Set<string>()),
      insertSyntheticScope: jest.fn(),
    } as unknown as WorkflowRuntimeGraph;

    fakeCoreStart = {} as unknown as jest.Mocked<CoreStart>;
    fakeContextDependencies = {} as unknown as jest.Mocked<ContextDependencies>;

    workflowExecutionCursor = createWorkflowExecutionCursorTestHarness({
      nodeId: 'node1',
      stackFrames: workflowExecution.scopeStack,
      workflowExecutionGraph,
    });

    stepIoService = {
      getOutputSizeStats: jest.fn().mockReturnValue({ totalBytes: 0, stepCount: 0 }),
      flush: jest.fn().mockResolvedValue(undefined),
    } as unknown as StepIoService;

    underTest = new WorkflowExecutionRuntimeManager({
      workflowExecution,
      workflowExecutionCursor,
      workflowLogger,
      workflowExecutionState,
      stepIoService,
      coreStart: fakeCoreStart as CoreStart,
      dependencies: fakeContextDependencies,
    });
  });

  describe('nodes navigation', () => {
    beforeEach(() => {
      workflowExecutionCursor = createWorkflowExecutionCursorTestHarness({
        nodeId: 'node1',
        workflowExecutionGraph,
      });
      underTest = new WorkflowExecutionRuntimeManager({
        workflowExecution,
        workflowExecutionCursor,
        workflowLogger,
        workflowExecutionState,
        stepIoService,
        coreStart: fakeCoreStart as CoreStart,
        dependencies: fakeContextDependencies,
      });
    });

    it('should return the current executing node', () => {
      const currentNode = underTest.getCurrentNode();
      expect(currentNode).toEqual(expect.objectContaining({ id: 'node1' }));
    });

    describe('navigateToNode()', () => {
      it('should not change current executing node', () => {
        underTest.navigateToNode('node3');
        const currentNode = underTest.getCurrentNode();
        expect(currentNode).toEqual(expect.objectContaining({ id: 'node1' }));
      });

      it('should change current node id in workflow execution state', () => {
        underTest.navigateToNode('node3');
        // navigateToNode only updates local state, not the workflow execution state
        // The state is only persisted when saveState is called
        expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
      });
    });

    describe('navigateToNextNode()', () => {
      it('should not change current executing node', () => {
        underTest.navigateToNextNode();
        const currentNode = underTest.getCurrentNode();
        expect(currentNode).toEqual(expect.objectContaining({ id: 'node1' }));
      });

      it('should persist undefined currentNodeId when there is no next node after commit', async () => {
        workflowExecutionCursor = createWorkflowExecutionCursorTestHarness({
          nodeId: 'node3',
          workflowExecutionGraph,
        });
        underTest = new WorkflowExecutionRuntimeManager({
          workflowExecution,
          workflowExecutionCursor,
          workflowLogger,
          workflowExecutionState,
          stepIoService,
          coreStart: fakeCoreStart as CoreStart,
          dependencies: fakeContextDependencies,
        });
        underTest.navigateToNextNode();
        workflowExecutionCursor.commitPendingNavigation();
        await underTest.saveState();
        expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            currentNodeId: undefined,
            status: ExecutionStatus.COMPLETED,
          })
        );
      });
    });
  });

  describe('start', () => {
    beforeEach(() => {
      mockDateNow = new Date('2025-08-05T20:00:00.000Z');
    });

    it('preserves the name assigned at creation when starting and resuming', async () => {
      workflowExecution.runName = 'Deploy staging';
      workflowExecution.workflowDefinition = {
        name: 'Deploy',
        version: '1',
        enabled: true,
        'run-name': 'A different name',
        triggers: [{ type: 'manual' }],
        steps: [],
      };

      await underTest.start();
      workflowExecution.currentNodeId = 'node2';
      await underTest.resume();

      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalledWith(
        expect.objectContaining({ runName: expect.anything() })
      );
      expect(underTest.getWorkflowExecution().runName).toBe('Deploy staging');
    });

    it('should set current step to the first node in the workflow', async () => {
      await underTest.start();
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          currentNodeId: 'node1',
          scopeStack: [],
        })
      );
    });

    it('should start the workflow execution and update workflow status in runtime', async () => {
      await underTest.start();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.RUNNING,
          startedAt: '2025-08-05T20:00:00.000Z',
        })
      );
      expect(underTest.getWorkflowExecutionStatus()).toBe(ExecutionStatus.RUNNING);
      expect(stepIoService.flush).not.toHaveBeenCalled();
      expect(workflowExecutionState.flushWorkflowAndSteps).toHaveBeenCalled();
    });

    it('should log workflow start', async () => {
      await underTest.start();

      expect(workflowLogger.logInfo).toHaveBeenCalledWith('Workflow execution started', {
        event: { action: 'workflow-start', category: ['workflow'] },
        tags: ['workflow', 'execution', 'start'],
      });
    });

    describe('OTEL trace fallback (EDOT / no APM transaction)', () => {
      const contextManager = new AsyncLocalStorageContextManager();

      beforeAll(() => {
        contextManager.enable();
        context.setGlobalContextManager(contextManager);
        Object.defineProperty(agent, 'currentTransaction', {
          configurable: true,
          enumerable: true,
          get: () => null,
        });
      });

      afterAll(() => {
        Reflect.deleteProperty(agent, 'currentTransaction');
        contextManager.disable();
        context.disable();
      });

      it('persists the active OTEL span trace id and span id on the execution', async () => {
        addTransactionLabelsMock.mockClear();
        const span = spanWithTraceId('0af7651916cd43dd8448eb211c80319c');

        await context.with(trace.setSpan(context.active(), span), async () => {
          await underTest.start();
        });

        expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
          traceId: '0af7651916cd43dd8448eb211c80319c',
          entryTransactionId: '0000000000000042',
        });
        expect(addTransactionLabelsMock).toHaveBeenCalledWith(
          expect.objectContaining({
            workflow_execution_id: 'testWorkflowExecutionid',
            workflow_id: 'test-workflow-id',
            service_name: 'kibana',
            transaction_hierarchy: 'task->steps',
            triggered_by: 'task_manager',
          })
        );
      });

      it('labels alert-triggered executions with alerting attribution', async () => {
        addTransactionLabelsMock.mockClear();
        workflowExecution.triggeredBy = 'alert';
        const span = spanWithTraceId('0af7651916cd43dd8448eb211c80319c');

        try {
          await context.with(trace.setSpan(context.active(), span), async () => {
            await underTest.start();
          });

          expect(addTransactionLabelsMock).toHaveBeenCalledWith(
            expect.objectContaining({
              transaction_hierarchy: 'alerting->workflow->steps',
              triggered_by: 'alerting',
            })
          );
          expect(addTransactionLabelsMock.mock.calls[0][0]).not.toHaveProperty('event_trigger_id');
        } finally {
          workflowExecution.triggeredBy = undefined;
        }
      });

      it('labels event-driven executions with event_trigger_id under the OTEL fallback', async () => {
        addTransactionLabelsMock.mockClear();
        workflowExecution.triggeredBy = 'cases.caseCreated';
        workflowExecution.context = {
          event: { eventChainDepth: 2 },
          metadata: { eventTriggerId: 'cases.caseCreated' },
        } as EsWorkflowExecution['context'];
        const span = spanWithTraceId('0af7651916cd43dd8448eb211c80319c');

        try {
          await context.with(trace.setSpan(context.active(), span), async () => {
            await underTest.start();
          });

          expect(addTransactionLabelsMock).toHaveBeenCalledWith(
            expect.objectContaining({
              triggered_by: 'task_manager',
              event_trigger_id: 'cases.caseCreated',
            })
          );
        } finally {
          workflowExecution.triggeredBy = undefined;
          workflowExecution.context = {} as EsWorkflowExecution['context'];
        }
      });

      it('does not persist a trace id when no OTEL span is active either', async () => {
        await underTest.start();

        expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalledWith({
          traceId: expect.anything(),
        });
        expect(workflowLogger.logWarn).toHaveBeenCalledWith(
          'No active Task Manager transaction or OTEL span found, proceeding without tracing'
        );
      });
    });

    describe('task manager APM labels (event-driven)', () => {
      let mockTransaction: {
        addLabels: jest.Mock;
        ids: Record<string, string>;
        outcome: string;
        _labels: Record<string, unknown>;
      };

      beforeEach(() => {
        mockTransaction = {
          addLabels: jest.fn(),
          ids: { 'transaction.id': 'txn-1', 'trace.id': 'trace-1' },
          outcome: 'success',
          _labels: {},
        };
        Object.defineProperty(agent, 'currentTransaction', {
          configurable: true,
          enumerable: true,
          get: () => mockTransaction,
        });
      });

      afterEach(() => {
        Reflect.deleteProperty(agent, 'currentTransaction');
        workflowExecution.triggeredBy = undefined;
        workflowExecution.context = {} as EsWorkflowExecution['context'];
      });

      it('adds event_trigger_id when triggeredBy is an event trigger id', async () => {
        workflowExecution.triggeredBy = 'cases.caseCreated';
        workflowExecution.context = {
          event: { eventChainDepth: 2 },
          metadata: { eventTriggerId: 'cases.caseCreated' },
        } as EsWorkflowExecution['context'];

        await underTest.start();

        expect(mockTransaction.addLabels.mock.calls[0][0]).toMatchObject({
          triggered_by: 'task_manager',
          event_trigger_id: 'cases.caseCreated',
        });
        expect(mockTransaction.addLabels.mock.calls[0][0]).not.toHaveProperty('event_chain_depth');
      });

      it('adds event_trigger_id when context.event has no chain depth', async () => {
        workflowExecution.triggeredBy = 'my.custom.trigger';
        workflowExecution.context = {
          event: { caseId: 'case-1' },
        } as EsWorkflowExecution['context'];

        await underTest.start();

        expect(mockTransaction.addLabels.mock.calls[0][0]).toMatchObject({
          triggered_by: 'task_manager',
          event_trigger_id: 'my.custom.trigger',
        });
        expect(mockTransaction.addLabels.mock.calls[0][0]).not.toHaveProperty('event_chain_depth');
      });

      it('does not add event_trigger_id for custom provenance without event evidence', async () => {
        workflowExecution.triggeredBy = 'attack-discovery-pipeline';
        workflowExecution.context = {} as EsWorkflowExecution['context'];

        await underTest.start();

        const labels = mockTransaction.addLabels.mock.calls[0][0] as Record<string, unknown>;
        expect(labels).toMatchObject({
          triggered_by: 'task_manager',
          workflow_execution_id: workflowExecution.id,
        });
        expect(labels).not.toHaveProperty('event_trigger_id');
        expect(labels).not.toHaveProperty('event_chain_depth');
      });

      it('does not add event labels for well-known triggeredBy values', async () => {
        workflowExecution.triggeredBy = 'scheduled';
        workflowExecution.context = {} as EsWorkflowExecution['context'];

        await underTest.start();

        const labels = mockTransaction.addLabels.mock.calls[0][0] as Record<string, unknown>;
        expect(labels).toMatchObject({
          triggered_by: 'task_manager',
          workflow_execution_id: workflowExecution.id,
        });
        expect(labels).not.toHaveProperty('event_trigger_id');
        expect(labels).not.toHaveProperty('event_chain_depth');
      });
    });
  });

  describe('resume', () => {
    beforeEach(() => {
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        status: ExecutionStatus.WAITING_FOR_INPUT,
        currentNodeId: 'node2',
      } as Partial<EsWorkflowExecution>);
      workflowExecutionCursor = createWorkflowExecutionCursorTestHarness({
        nodeId: 'node1',
        workflowExecutionGraph,
      });
      underTest = new WorkflowExecutionRuntimeManager({
        workflowExecution,
        workflowExecutionCursor,
        workflowLogger,
        workflowExecutionState,
        stepIoService,
        coreStart: fakeCoreStart as CoreStart,
        dependencies: fakeContextDependencies,
      });
    });

    it('should not have RUNNING status before resuming', () => {
      expect(underTest.getWorkflowExecutionStatus()).not.toBe(ExecutionStatus.RUNNING);
    });

    it('should load workflow execution state', async () => {
      await underTest.resume();
      expect(workflowExecutionState.load).toHaveBeenCalled();
    });

    it('should set current step to the node from execution', async () => {
      await underTest.resume();

      expect(underTest.getCurrentNode()).toEqual(expect.objectContaining({ id: 'node2' }));
    });

    it('should update workflow status to RUNNING', async () => {
      await underTest.resume();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.RUNNING,
      });
    });

    it('should load state before marking the execution as RUNNING', async () => {
      const callOrder: string[] = [];
      (workflowExecutionState.load as jest.Mock).mockImplementation(async () => {
        callOrder.push('load');
      });
      (workflowExecutionState.updateWorkflowExecution as jest.Mock).mockImplementation(() => {
        callOrder.push('update');
      });

      await underTest.resume();

      expect(callOrder).toEqual(['load', 'update']);
    });
  });

  describe('saveState', () => {
    beforeEach(() => {
      mockDateNow = new Date('2025-08-06T00:00:04.000Z');
      underTest.navigateToNode('node3');
    });

    it('should update local currentNodeId after pending navigation is committed', async () => {
      workflowExecutionCursor.commitPendingNavigation();
      await underTest.saveState();
      expect(underTest.getCurrentNode()).toEqual(expect.objectContaining({ id: 'node3' }));
    });

    it('should persist scope stack from the execution cursor', async () => {
      workflowExecutionCursor.commitPendingNavigation();
      await underTest.saveState();
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeStack: expect.any(Array),
        })
      );
    });

    it('should complete workflow execution if no nodes to process', async () => {
      workflowExecutionCursor.setCurrentNodeId(undefined);

      await underTest.saveState();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.COMPLETED,
          finishedAt: '2025-08-06T00:00:04.000Z',
          duration: 14404000,
        })
      );
    });

    it.each([
      ExecutionStatus.WAITING,
      ExecutionStatus.WAITING_FOR_INPUT,
      ExecutionStatus.WAITING_FOR_CHILD,
    ])('should not complete a parked %s execution when current node is missing', async (status) => {
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        ...workflowExecution,
        status,
      });
      workflowExecutionCursor.setCurrentNodeId(undefined);

      await underTest.saveState();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.not.objectContaining({ status: ExecutionStatus.COMPLETED })
      );
      expect(underTest.takeJustFinalizedTerminalState()).toBe(false);
      expect(workflowLogger.logInfo).not.toHaveBeenCalledWith(
        `Workflow execution completed successfully`,
        expect.anything()
      );
    });

    it('should finalize the terminal state only once when saved again after completion', async () => {
      workflowExecutionCursor.setCurrentNodeId(undefined);
      await underTest.saveState();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.COMPLETED,
          finishedAt: '2025-08-06T00:00:04.000Z',
          duration: 14404000,
        })
      );
      expect(underTest.takeJustFinalizedTerminalState()).toBe(true);
      expect(underTest.takeJustFinalizedTerminalState()).toBe(false);

      // The execution loop saves once more after the flow loop exits, with the status already stored.
      jest.mocked(workflowExecutionState.getWorkflowExecution).mockReturnValue({
        ...workflowExecution,
        status: ExecutionStatus.COMPLETED,
        finishedAt: '2025-08-06T00:00:04.000Z',
        duration: 14404000,
      });
      mockDateNow = new Date('2025-08-06T00:00:05.000Z');
      await underTest.saveState();

      const secondUpdate = jest.mocked(workflowExecutionState.updateWorkflowExecution).mock
        .lastCall?.[0];
      expect(secondUpdate).toEqual(expect.objectContaining({ status: ExecutionStatus.COMPLETED }));
      expect(secondUpdate).not.toHaveProperty('finishedAt');
      expect(secondUpdate).not.toHaveProperty('duration');
      expect(underTest.takeJustFinalizedTerminalState()).toBe(false);
      expect(workflowLogger.logInfo).toHaveBeenCalledTimes(1);
      expect(workflowLogger.logInfo).toHaveBeenCalledWith(
        'Workflow execution completed successfully',
        expect.anything()
      );
    });

    it('should log workflow completion', async () => {
      workflowExecutionCursor.setCurrentNodeId(undefined);

      await underTest.saveState();
      expect(workflowLogger.logInfo).toHaveBeenCalledWith(
        `Workflow execution completed successfully`,
        {
          event: {
            action: 'workflow-complete',
            category: ['workflow'],
            outcome: 'success',
          },
          tags: ['workflow', 'execution', 'complete'],
        }
      );
    });

    it('should fail workflow execution if workflow error is set', async () => {
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        ...workflowExecution,
        startedAt: '2025-08-05T00:00:00.000Z',
      });
      underTest.setWorkflowError(new Error('Second step failed'));
      await underTest.saveState();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.FAILED,
          finishedAt: '2025-08-06T00:00:04.000Z',
          duration: 86404000,
        })
      );
    });

    it('should save the current nodeId in workflow execution state', async () => {
      underTest.navigateToNode('node2');
      workflowExecutionCursor.commitPendingNavigation();
      await underTest.saveState();
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          currentNodeId: 'node2',
        })
      );
    });

    it('should log workflow failure', async () => {
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        ...workflowExecution,
        startedAt: '2025-08-05T00:00:00.000Z',
      });
      underTest.setWorkflowError(new Error('Second step failed'));
      await underTest.saveState();

      expect(workflowLogger.logInfo).toHaveBeenCalledWith(`Workflow execution failed`, {
        event: {
          action: 'workflow-complete',
          category: ['workflow'],
          outcome: 'failure',
        },
        tags: ['workflow', 'execution', 'complete'],
      });
    });

    it('should preserve CANCELLED status when a cursor error was captured before cancellation', async () => {
      // Simulate: step fails (cursor captures error), then workflow is cancelled.
      // saveState must persist CANCELLED, not FAILED.
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
        ...workflowExecution,
        startedAt: '2025-08-05T00:00:00.000Z',
        status: ExecutionStatus.CANCELLED,
      });
      underTest.setWorkflowError(new Error('step failed before cancel'));

      await underTest.saveState();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ status: ExecutionStatus.CANCELLED })
      );
      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalledWith(
        expect.objectContaining({ status: ExecutionStatus.FAILED })
      );
    });

    describe.each(TerminalExecutionStatuses)('for status %s', (status) => {
      beforeEach(() => {
        (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue({
          startedAt: '2025-08-05T00:00:00.000Z',
          status,
        } as Partial<EsWorkflowStepExecution>);
        buildWorkflowContextMock.mockReturnValue({} as WorkflowContext);
      });

      it('should set finishedAt and duration if not set', async () => {
        await underTest.saveState();

        expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            finishedAt: '2025-08-06T00:00:04.000Z',
          })
        );
      });

      it('should update duration', async () => {
        await underTest.saveState();

        expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            duration: 86404000,
          })
        );
      });

      it('should build final workflow context', async () => {
        buildWorkflowContextMock.mockReturnValue({
          execution: {} as WorkflowExecutionContext,
        } as WorkflowContext);
        await underTest.saveState();

        expect(buildWorkflowContextMock).toHaveBeenCalledWith(
          {
            startedAt: '2025-08-05T00:00:00.000Z',
            status,
          },
          fakeCoreStart,
          fakeContextDependencies
        );
        expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            context: {
              execution: {},
            },
          })
        );
      });
    });
  });

  describe('enterScope', () => {
    const navigateToEnterNode = (nodeMock: GraphNodeUnion) => {
      workflowExecutionGraph.getNode = jest.fn().mockReturnValue(nodeMock);
      underTest.navigateToNode('node3');
      workflowExecutionCursor.commitPendingNavigation();
    };

    it('should enter a new scope with step id when node type is enter-* and no name is provided', async () => {
      navigateToEnterNode({
        id: 'node3',
        type: 'enter-normal-path',
        stepId: 'fakeStepId3',
        stepType: 'fakeStepType3',
      } as GraphNodeUnion);
      underTest.enterScope();
      expect(underTest.getCurrentNodeScope()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            stepId: 'fakeStepId3',
            nestedScopes: [expect.objectContaining({ nodeId: 'node3' })],
          }),
        ])
      );
    });

    it('should enter a new scope with the provided name', async () => {
      navigateToEnterNode({
        id: 'node3',
        type: 'enter-normal-path',
        stepId: 'fakeStepId3',
        stepType: 'fakeStepType3',
      } as GraphNodeUnion);
      underTest.enterScope('fake-scope-id');
      const scopeStack = underTest.getCurrentNodeScope();
      const lastFrame = scopeStack[scopeStack.length - 1];
      expect(lastFrame.nestedScopes[0]).toEqual(
        expect.objectContaining({
          nodeId: 'node3',
          nodeType: 'enter-normal-path',
          scopeId: 'fake-scope-id',
        })
      );
    });

    it('should add scope entry for the current node via setCurrentScopeId', async () => {
      navigateToEnterNode({
        id: 'node3',
        type: 'atomic',
        stepId: 'fakeStepId3',
        stepType: 'fakeStepType3',
      } as GraphNodeUnion);
      underTest.enterScope('fake-scope-id');
      expect(underTest.getCurrentNodeScope()).toEqual([
        expect.objectContaining({
          stepId: 'fakeStepId3',
          nestedScopes: [
            expect.objectContaining({
              nodeId: 'node3',
              scopeId: 'fake-scope-id',
            }),
          ],
        }),
      ]);
    });
  });

  describe('getTraceId', () => {
    it('should return the workflow execution id', () => {
      expect(underTest.getTraceId()).toBe('testWorkflowExecutionid');
    });
  });

  describe('getEntryTransactionId', () => {
    it('should return undefined initially', () => {
      expect(underTest.getEntryTransactionId()).toBeUndefined();
    });
  });

  describe('getWorkflowExecution', () => {
    it('should return the current workflow execution from state', () => {
      const result = underTest.getWorkflowExecution();
      expect(result).toBe(workflowExecution);
    });
  });

  describe('getCurrentNode', () => {
    it('should return null when the execution cursor has no current node', () => {
      workflowExecutionCursor.setCurrentNodeId(undefined);
      expect(underTest.getCurrentNode()).toBeNull();
    });
  });

  describe('navigateToNode', () => {
    it('should throw when nodeId is not in the graph', () => {
      (workflowExecutionGraph.getNode as jest.Mock).mockReturnValue(undefined);
      expect(() => underTest.navigateToNode('nonexistent')).toThrow(
        'Node with ID nonexistent is not part of the workflow graph'
      );
    });
  });

  describe('navigateToAfterNode', () => {
    it('should set next node to the one after the given nodeId', async () => {
      underTest.navigateToAfterNode('node1');
      workflowExecutionCursor.commitPendingNavigation();
      await underTest.saveState();
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ currentNodeId: 'node2' })
      );
    });

    it('should set next node to undefined when given the last node', async () => {
      workflowExecutionCursor = createWorkflowExecutionCursorTestHarness({
        nodeId: 'node3',
        workflowExecutionGraph,
      });
      underTest = new WorkflowExecutionRuntimeManager({
        workflowExecution,
        workflowExecutionCursor,
        workflowLogger,
        workflowExecutionState,
        stepIoService,
        coreStart: fakeCoreStart as CoreStart,
        dependencies: fakeContextDependencies,
      });
      underTest.navigateToAfterNode('node3');
      workflowExecutionCursor.commitPendingNavigation();
      await underTest.saveState();
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ currentNodeId: undefined, status: ExecutionStatus.COMPLETED })
      );
    });
  });

  describe('setWorkflowOutputs', () => {
    it('should update workflow execution context with output', () => {
      underTest.setWorkflowOutputs({ result: 'done' });
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        context: {
          ...(workflowExecution.context || {}),
          output: { result: 'done' },
        },
      });
    });
  });

  describe('writeScopedVariables', () => {
    const installWorkflowState = () => {
      (workflowExecutionState.updateWorkflowExecution as jest.Mock).mockImplementation(
        (update: { state?: EsWorkflowExecution['state'] }) => {
          workflowExecution = {
            ...workflowExecution,
            state: {
              ...workflowExecution.state,
              ...update.state,
            },
          };
          (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(
            workflowExecution
          );
        }
      );
    };

    beforeEach(() => {
      stepIoService = createVariableAwareStepIoService();
      underTest = new WorkflowExecutionRuntimeManager({
        workflowExecution,
        workflowExecutionCursor,
        workflowLogger,
        workflowExecutionState,
        stepIoService,
        coreStart: fakeCoreStart as CoreStart,
        dependencies: fakeContextDependencies,
      });
    });

    it('writes each key as variable IO and updates the workflow directory', async () => {
      installWorkflowState();
      underTest.writeScopedVariables({ userId: 'alice', count: 2 }, []);

      const userStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'userId',
      });
      const countStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'count',
      });
      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: userStorageId,
          type: 'variable',
          value: 'alice',
        })
      );
      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: countStorageId,
          type: 'variable',
          value: 2,
        })
      );
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        state: {
          variables: {
            userId: variableExecutionIoId({
              workflowExecutionId: 'testWorkflowExecutionid',
              scope: MAIN_VARIABLE_SCOPE,
              name: 'userId',
            }),
            count: variableExecutionIoId({
              workflowExecutionId: 'testWorkflowExecutionid',
              scope: MAIN_VARIABLE_SCOPE,
              name: 'count',
            }),
          },
        },
      });

      const batch = await stepIoService.readBatch([
        {
          ioId: executionIoId('variable', userStorageId),
          contextId: `${MAIN_VARIABLE_SCOPE}:userId`,
          type: 'variable',
        },
        {
          ioId: executionIoId('variable', countStorageId),
          contextId: `${MAIN_VARIABLE_SCOPE}:count`,
          type: 'variable',
        },
      ]);
      expect(batch.get(executionIoId('variable', userStorageId))).toBe('alice');
      expect(batch.get(executionIoId('variable', countStorageId))).toBe(2);
    });

    it('overwrites the same variable IO id on reassignment and keeps the directory entry', async () => {
      installWorkflowState();
      underTest.writeScopedVariables({ count: 1 }, []);
      underTest.writeScopedVariables({ count: 99 }, []);

      const countStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'count',
      });
      const countIoId = variableExecutionIoId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'count',
      });

      expect(stepIoService.write).toHaveBeenCalledTimes(2);
      expect(workflowExecution.state?.variables).toEqual({ count: countIoId });

      const batch = await stepIoService.readBatch([
        {
          ioId: executionIoId('variable', countStorageId),
          contextId: `${MAIN_VARIABLE_SCOPE}:count`,
          type: 'variable',
        },
      ]);
      expect(batch.get(executionIoId('variable', countStorageId))).toBe(99);
    });

    it('keeps one directory entry per key across repeated foreach-style overwrites', async () => {
      installWorkflowState();
      underTest.writeScopedVariables({ item: 'a', index: 0 }, []);
      underTest.writeScopedVariables({ item: 'b', index: 1 }, []);
      underTest.writeScopedVariables({ item: 'c', index: 2 }, []);

      expect(Object.keys(workflowExecution.state?.variables ?? {}).sort()).toEqual([
        'index',
        'item',
      ]);
      expect(stepIoService.write).toHaveBeenCalledTimes(6);

      const itemStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'item',
      });
      const batch = await stepIoService.readBatch([
        {
          ioId: executionIoId('variable', itemStorageId),
          contextId: `${MAIN_VARIABLE_SCOPE}:item`,
          type: 'variable',
        },
      ]);
      expect(batch.get(executionIoId('variable', itemStorageId))).toBe('c');
    });

    it('writes branch-scoped variable IO and updates only the synthetic branch directory', async () => {
      installWorkflowState();
      workflowExecution = {
        ...workflowExecution,
        state: {
          variables: {
            shared: variableExecutionIoId({
              workflowExecutionId: 'testWorkflowExecutionid',
              scope: MAIN_VARIABLE_SCOPE,
              name: 'shared',
            }),
          },
        },
      };
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(workflowExecution);

      const branchFrames: StackFrame[] = [
        {
          stepId: 'fanOut',
          nestedScopes: [
            {
              nodeId: 'enterParallel_fanOut',
              nodeType: 'enter-parallel',
              scopeId: '0',
            },
          ],
        },
      ];
      const syntheticId = 'synthetic-branch-0';
      const syntheticState: { variables?: Record<string, string> } = { variables: {} };

      (workflowExecutionState.getLatestStepExecution as jest.Mock).mockImplementation(
        (stepId: string) => {
          if (stepId === 'fanOut') {
            return {
              id: 'parallel-exec',
              stepId: 'fanOut',
              state: {
                branches: [{ index: 0, syntheticStepExecutionId: syntheticId }],
              },
            };
          }
          return undefined;
        }
      );
      (workflowExecutionState.getStepExecution as jest.Mock).mockImplementation((id: string) => {
        if (id === syntheticId) {
          return { id: syntheticId, stepId: 'branch-0', state: syntheticState };
        }
        return undefined;
      });
      (workflowExecutionState.upsertStep as jest.Mock).mockImplementation(
        (step: { id: string; state?: { variables?: Record<string, string> } }) => {
          if (step.id === syntheticId && step.state?.variables) {
            syntheticState.variables = step.state.variables;
          }
        }
      );

      underTest.writeScopedVariables({ local: 'branch-only', shared: 'shadow' }, branchFrames);

      const scopeToken = 'enterParallel_fanOut:0';
      const localStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: scopeToken,
        name: 'local',
      });
      const sharedStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: scopeToken,
        name: 'shared',
      });

      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: localStorageId,
          type: 'variable',
          value: 'branch-only',
        })
      );
      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: sharedStorageId,
          type: 'variable',
          value: 'shadow',
        })
      );
      // Main directory unchanged (shadow stays branch-local).
      expect(workflowExecution.state?.variables).toEqual({
        shared: variableExecutionIoId({
          workflowExecutionId: 'testWorkflowExecutionid',
          scope: MAIN_VARIABLE_SCOPE,
          name: 'shared',
        }),
      });
      expect(syntheticState.variables).toEqual({
        local: variableExecutionIoId({
          workflowExecutionId: 'testWorkflowExecutionid',
          scope: scopeToken,
          name: 'local',
        }),
        shared: variableExecutionIoId({
          workflowExecutionId: 'testWorkflowExecutionid',
          scope: scopeToken,
          name: 'shared',
        }),
      });
    });

    it('seeds an empty main directory when the first data.set is branch-scoped', () => {
      installWorkflowState();
      const branchFrames: StackFrame[] = [
        {
          stepId: 'fanOut',
          nestedScopes: [
            {
              nodeId: 'enterParallel_fanOut',
              nodeType: 'enter-parallel',
              scopeId: '1',
            },
          ],
        },
      ];
      const syntheticId = 'synthetic-branch-1';
      (workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
        id: 'parallel-exec',
        stepId: 'fanOut',
        state: {
          branches: [{ index: 0 }, { index: 1, syntheticStepExecutionId: syntheticId }],
        },
      });
      (workflowExecutionState.getStepExecution as jest.Mock).mockReturnValue({
        id: syntheticId,
        stepId: 'branch-1',
        state: { variables: {} },
      });

      underTest.writeScopedVariables({ onlyInBranch: true }, branchFrames);

      expect(workflowExecution.state?.variables).toEqual({});
    });

    it('stores a secret as its mask and points the directory at that document', () => {
      const secret = 'sup3r-s3cret-api-key';
      const scrubber = createSecretScrubber();
      scrubber.add({ value: secret, name: 'api_key' });
      fakeContextDependencies.workflowSecrets = {
        values: new Map([['api_key', secret]]),
        scrubber,
      };
      installWorkflowState();

      underTest.writeScopedVariables({ token: `Bearer ${secret}`, count: 2 }, []);

      const tokenStorageId = buildVariableStorageId({
        workflowExecutionId: 'testWorkflowExecutionid',
        scope: MAIN_VARIABLE_SCOPE,
        name: 'token',
      });
      const masked = 'Bearer [secrets.api_key]';
      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          executionId: tokenStorageId,
          type: 'variable',
          value: masked,
          sizeBytes: safeOutputSize(masked),
        })
      );
      expect(stepIoService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'variable',
          value: 2,
        })
      );
      expect(workflowExecution.state?.variables).toEqual({
        token: variableExecutionIoId({
          workflowExecutionId: 'testWorkflowExecutionid',
          scope: MAIN_VARIABLE_SCOPE,
          name: 'token',
        }),
        count: variableExecutionIoId({
          workflowExecutionId: 'testWorkflowExecutionid',
          scope: MAIN_VARIABLE_SCOPE,
          name: 'count',
        }),
      });
    });

    it('writes nothing when a value cannot be checked for secrets', () => {
      const scrubber = createSecretScrubber();
      fakeContextDependencies.workflowSecrets = { values: new Map(), scrubber };
      installWorkflowState();
      workflowExecution = {
        ...workflowExecution,
        state: { variables: { keep: 'existing-id' } },
      };
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(workflowExecution);
      const circular: Record<string, unknown> = {};
      circular.self = circular;

      expect(() => underTest.writeScopedVariables({ token: circular }, [])).toThrow(
        SecretScrubbingError
      );
      expect(stepIoService.write).not.toHaveBeenCalled();
      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
      expect(workflowExecution.state?.variables).toEqual({ keep: 'existing-id' });
    });
  });

  describe('setWorkflowStatus', () => {
    it('should update status', () => {
      underTest.setWorkflowStatus(ExecutionStatus.FAILED);
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.FAILED,
      });
    });
  });

  describe('setWorkflowCancelled', () => {
    it('should update status to CANCELLED with reason and metadata', () => {
      underTest.setWorkflowCancelled('user requested');
      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.CANCELLED,
        cancellationReason: 'user requested',
        cancelledAt: '2025-07-05T20:00:00.000Z',
        cancelledBy: 'workflow',
      });
    });
  });

  describe('getWorkflowErrorSerialized', () => {
    it('should return serialized error from the execution cursor', () => {
      underTest.setWorkflowError(new Error('something broke'));
      expect(underTest.getWorkflowErrorSerialized()).toEqual(
        expect.objectContaining({ type: 'Error', message: 'something broke' })
      );
    });

    it('should return undefined when cursor has no error', () => {
      expect(underTest.getWorkflowErrorSerialized()).toBeUndefined();
    });
  });

  describe('setWorkflowError', () => {
    it('should serialize and set error on the execution cursor', () => {
      underTest.setWorkflowError(new Error('something broke'));
      expect(workflowExecutionCursor.error).toEqual(
        expect.objectContaining({ message: 'something broke' })
      );
    });

    it('should clear driver error when passed undefined', () => {
      underTest.setWorkflowError(new Error('something broke'));
      underTest.setWorkflowError(undefined);
      expect(workflowExecutionCursor.error).toBeUndefined();
    });
  });

  describe('markWorkflowTimeouted', () => {
    it('should set status to TIMED_OUT with finishedAt and duration', () => {
      const stopSpy = jest.spyOn(workflowExecutionCursor, 'stop');

      underTest.markWorkflowTimeouted();

      expect(workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ExecutionStatus.TIMED_OUT,
          finishedAt: '2025-07-05T20:00:00.000Z',
        })
      );
      expect(stopSpy).toHaveBeenCalled();

      stopSpy.mockRestore();
    });
  });

  describe('unwindScopes', () => {
    const setExecutionCursorStack = (stackFrames: StackFrame[]) => {
      (workflowExecutionCursor as unknown as { stackFrames: StackFrame[] }).stackFrames =
        stackFrames.map((frame) => ({
          stepId: frame.stepId,
          nestedScopes: frame.nestedScopes.map((scope) => ({ ...scope })),
        }));
    };

    it('should unwind all scopes when no shouldStop predicate is given', () => {
      setExecutionCursorStack([
        {
          stepId: 'step1',
          nestedScopes: [{ nodeId: 'n1', nodeType: 'enter-foreach' }],
        },
        {
          stepId: 'step2',
          nestedScopes: [{ nodeId: 'n2', nodeType: 'enter-if' }],
        },
      ]);

      const mockFactory = {
        createStepExecutionRuntime: jest.fn().mockReturnValue({
          stepExecutionExists: jest.fn().mockReturnValue(true),
          finishStep: jest.fn(),
        }),
      };

      underTest.unwindScopes(mockFactory as any);

      expect(mockFactory.createStepExecutionRuntime).toHaveBeenCalledTimes(2);
      expect(mockFactory.createStepExecutionRuntime).toHaveBeenNthCalledWith(1, {
        nodeId: 'n2',
        stackFrames: [
          {
            stepId: 'step1',
            nestedScopes: [{ nodeId: 'n1', nodeType: 'enter-foreach' }],
          },
        ],
      });
      expect(mockFactory.createStepExecutionRuntime).toHaveBeenNthCalledWith(2, {
        nodeId: 'n1',
        stackFrames: [],
      });
      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should stop before the matching scope (exclusive) when shouldStop matches', () => {
      setExecutionCursorStack([
        {
          stepId: 'loopStep',
          nestedScopes: [{ nodeId: 'loop', nodeType: 'enter-foreach' }],
        },
        {
          stepId: 'innerStep',
          nestedScopes: [{ nodeId: 'inner', nodeType: 'enter-if' }],
        },
      ]);

      const mockFactory = {
        createStepExecutionRuntime: jest.fn().mockReturnValue({
          stepExecutionExists: jest.fn().mockReturnValue(false),
          finishStep: jest.fn(),
        }),
      };

      underTest.unwindScopes(mockFactory as any, (scope) => scope.nodeType === 'enter-foreach');

      expect(mockFactory.createStepExecutionRuntime).toHaveBeenCalledTimes(1);
      expect(mockFactory.createStepExecutionRuntime).toHaveBeenCalledWith({
        nodeId: 'inner',
        stackFrames: [
          {
            stepId: 'loopStep',
            nestedScopes: [{ nodeId: 'loop', nodeType: 'enter-foreach' }],
          },
        ],
      });
      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should include the matching scope when inclusive is true', () => {
      setExecutionCursorStack([
        {
          stepId: 'loopStep',
          nestedScopes: [{ nodeId: 'loop', nodeType: 'enter-foreach' }],
        },
      ]);

      const mockFactory = {
        createStepExecutionRuntime: jest.fn().mockReturnValue({
          stepExecutionExists: jest.fn().mockReturnValue(true),
          finishStep: jest.fn(),
        }),
      };

      underTest.unwindScopes(mockFactory as any, (scope) => scope.nodeType === 'enter-foreach', {
        inclusive: true,
      });

      expect(mockFactory.createStepExecutionRuntime).toHaveBeenCalledTimes(1);
      expect(mockFactory.createStepExecutionRuntime).toHaveBeenCalledWith({
        nodeId: 'loop',
        stackFrames: [],
      });
      expect(workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('saveState with APM transaction', () => {
    it('should end workflow transaction for alerting-triggered workflows on terminal status', async () => {
      const mockEnd = jest.fn();
      (underTest as any).workflowTransaction = {
        type: 'workflow_execution',
        outcome: 'success',
        end: mockEnd,
      };
      workflowExecutionCursor.setCurrentNodeId(undefined);

      await underTest.saveState();

      expect(mockEnd).toHaveBeenCalled();
    });

    it('should not end transaction for task-manager-triggered workflows', async () => {
      const mockEnd = jest.fn();
      (underTest as any).workflowTransaction = {
        type: 'task',
        outcome: 'success',
        end: mockEnd,
      };
      workflowExecutionCursor.setCurrentNodeId(undefined);

      await underTest.saveState();

      expect(mockEnd).not.toHaveBeenCalled();
    });
  });

  describe('reportTelemetryIfTerminal', () => {
    it('should report telemetry when terminal status and telemetry client is available', async () => {
      const mockReport = jest.fn();
      const telemetryClient = { reportWorkflowExecutionTerminated: mockReport };
      (underTest as any).telemetryClient = telemetryClient;
      workflowExecutionCursor.setCurrentNodeId(undefined);

      (workflowExecutionState as any).getAllStepExecutions = jest.fn().mockReturnValue([]);

      await underTest.saveState();

      expect(mockReport).toHaveBeenCalledWith(
        expect.objectContaining({
          finalStatus: ExecutionStatus.COMPLETED,
        })
      );
    });

    it('should not report telemetry twice', async () => {
      const mockReport = jest.fn();
      const telemetryClient = { reportWorkflowExecutionTerminated: mockReport };
      (underTest as any).telemetryClient = telemetryClient;
      workflowExecutionCursor.setCurrentNodeId(undefined);
      (workflowExecutionState as any).getAllStepExecutions = jest.fn().mockReturnValue([]);

      await underTest.saveState();
      await underTest.saveState();

      expect(mockReport).toHaveBeenCalledTimes(1);
    });

    it.each([
      [ExecutionStatus.COMPLETED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCompleted],
      [ExecutionStatus.FAILED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed],
      [ExecutionStatus.CANCELLED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCancelled],
    ])(
      'should report composition fields for a %s child execution after the context is rebuilt',
      async (status, eventType) => {
        const analytics = analyticsServiceMock.createAnalyticsServiceStart();
        const childWorkflowExecution = {
          ...workflowExecution,
          context: {
            parentDepth: 1,
            parentWorkflowExecutionId: 'parent-execution-id',
            parentWorkflowId: 'parent-workflow-id',
            parentWorkflowInvocation: 'sync',
          },
          status,
          triggeredBy: 'workflow-step',
          workflowDefinition: { steps: [] } as Partial<WorkflowYaml> as WorkflowYaml,
        } as EsWorkflowExecution;
        (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(
          childWorkflowExecution
        );
        // The rebuilt context has the render shape, without the raw parent* keys.
        buildWorkflowContextMock.mockReturnValue({
          execution: {} as WorkflowExecutionContext,
          parent: {
            depth: 2,
            executionId: 'parent-execution-id',
            workflowId: 'parent-workflow-id',
          },
        } as WorkflowContext);
        underTest = new WorkflowExecutionRuntimeManager({
          coreStart: fakeCoreStart as CoreStart,
          dependencies: fakeContextDependencies,
          stepIoService,
          telemetryClient: new WorkflowExecutionTelemetryClient(analytics, loggerMock.create()),
          workflowExecution: childWorkflowExecution,
          workflowExecutionCursor,
          workflowExecutionState,
          workflowLogger,
        });
        workflowExecutionCursor.setCurrentNodeId(undefined);

        await underTest.saveState();

        expect(analytics.reportEvent).toHaveBeenCalledWith(
          eventType,
          expect.objectContaining({
            compositionDepth: 2,
            parentWorkflowId: 'parent-workflow-id',
            parentWorkflowInvocation: 'sync',
          })
        );
      }
    );

    it.each([
      [ExecutionStatus.COMPLETED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCompleted],
      [ExecutionStatus.FAILED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed],
      [ExecutionStatus.CANCELLED, WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCancelled],
    ])(
      'should report the execution chain, and no flat lineage ids, for a %s child execution after the context is rebuilt',
      async (status, eventType) => {
        const analytics = analyticsServiceMock.createAnalyticsServiceStart();
        const childWorkflowExecution = {
          ...workflowExecution,
          context: {
            executionChain: [
              {
                executionId: 'root-execution-id',
                invocation: 'async',
                workflowId: 'root-workflow-id',
              },
              {
                executionId: 'parent-execution-id',
                invocation: 'sync',
                workflowId: 'parent-workflow-id',
              },
            ],
            parentDepth: 1,
            parentWorkflowExecutionId: 'parent-execution-id',
            parentWorkflowId: 'parent-workflow-id',
            parentWorkflowInvocation: 'sync',
          },
          status,
          triggeredBy: 'workflow-step',
          workflowDefinition: { steps: [] } as Partial<WorkflowYaml> as WorkflowYaml,
        } as EsWorkflowExecution;
        (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(
          childWorkflowExecution
        );
        // The rebuilt context has the render shape, without the raw parent* and chain keys.
        buildWorkflowContextMock.mockReturnValue({
          execution: {} as WorkflowExecutionContext,
          parent: {
            depth: 2,
            executionId: 'parent-execution-id',
            workflowId: 'parent-workflow-id',
          },
        } as WorkflowContext);
        underTest = new WorkflowExecutionRuntimeManager({
          coreStart: fakeCoreStart as CoreStart,
          dependencies: fakeContextDependencies,
          stepIoService,
          telemetryClient: new WorkflowExecutionTelemetryClient(analytics, loggerMock.create()),
          workflowExecution: childWorkflowExecution,
          workflowExecutionCursor,
          workflowExecutionState,
          workflowLogger,
        });
        workflowExecutionCursor.setCurrentNodeId(undefined);

        await underTest.saveState();

        expect(analytics.reportEvent).toHaveBeenCalledWith(
          eventType,
          expect.objectContaining({
            executionChain: [
              {
                executionId: 'root-execution-id',
                invocation: 'async',
                workflowId: 'root-workflow-id',
              },
              {
                executionId: 'parent-execution-id',
                invocation: 'sync',
                workflowId: 'parent-workflow-id',
              },
            ],
            compositionDepth: 2,
          })
        );
      }
    );

    it('reports the execution error returned by updateWorkflowExecution in failure telemetry', async () => {
      const analytics = analyticsServiceMock.createAnalyticsServiceStart();
      const execution = {
        ...workflowExecution,
        workflowDefinition: { steps: [] } as Partial<WorkflowYaml> as WorkflowYaml,
      };
      (workflowExecutionState.getWorkflowExecution as jest.Mock).mockReturnValue(execution);
      (workflowExecutionState.updateWorkflowExecution as jest.Mock).mockImplementation(
        (update: Partial<EsWorkflowExecution>) => ({
          ...execution,
          ...update,
          error: { type: 'Error', message: 'failed with [secrets.api_key]' },
        })
      );
      underTest = new WorkflowExecutionRuntimeManager({
        coreStart: fakeCoreStart as CoreStart,
        dependencies: fakeContextDependencies,
        stepIoService,
        telemetryClient: new WorkflowExecutionTelemetryClient(analytics, loggerMock.create()),
        workflowExecution: execution,
        workflowExecutionCursor,
        workflowExecutionState,
        workflowLogger,
      });
      workflowExecutionCursor.captureError(new Error('failed with raw-secret-value'));

      await underTest.saveState();

      expect(analytics.reportEvent).toHaveBeenCalledWith(
        WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed,
        expect.objectContaining({
          errorMessage: 'failed with [secrets.api_key]',
        })
      );
    });
  });
});
