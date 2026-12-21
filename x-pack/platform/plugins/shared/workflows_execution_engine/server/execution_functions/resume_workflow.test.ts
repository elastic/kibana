/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { ExecutionStatus, isTerminalStatus, WORKFLOW_EXECUTE_STEP_TYPE } from '@kbn/workflows';
import { WORKFLOW_EXECUTION_FAILED_TRIGGER_ID } from '@kbn/workflows-extensions/server';

import { mockContextDependencies } from './__mock__/context_dependencies';
import {
  buildMockSetupDependenciesReturn,
  createFakeKibanaRequest,
  createMockLogger,
  createMockStepExecutionRepository,
  createMockWorkflowExecutionEngineConfig,
  createMockWorkflowExecutionRepository,
  createMockWorkflowRuntime,
  getExpectedWorkflowExecutionLoopCallArgs,
} from './execution_functions_test_utils';
import { resumeWorkflow } from './resume_workflow';
import { setupDependencies } from './setup_dependencies';
import type { WorkflowsMeteringService } from '../metering';
import { workflowsExecutionEngineMock } from '../mocks';
import { createMockWorkflowDataClient } from '../repositories/data_access_layer/mocks';
import { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { DYNAMIC_TIMEOUT_STATE_KEY } from '../step/wait_for_input_step/hitl_timeout_helpers';
import type { WorkflowsExecutionEnginePluginStart } from '../types';
import { workflowExecutionLoop } from '../workflow_execution_loop';

jest.mock('./setup_dependencies');
jest.mock('../workflow_execution_loop', () => ({
  workflowExecutionLoop: jest.fn().mockResolvedValue(undefined),
}));

const mockSetupDependencies = setupDependencies as jest.MockedFunction<typeof setupDependencies>;
const mockWorkflowExecutionLoop = workflowExecutionLoop as jest.MockedFunction<
  typeof workflowExecutionLoop
>;

const mockWorkflowExecutionEngine = workflowsExecutionEngineMock.createStart();

describe('resumeWorkflow', () => {
  it.each([false, true])('finalizes identity failure (inherited: %s)', async (inherited) => {
    jest.clearAllMocks();
    const dependencies = mockContextDependencies();
    jest.spyOn(dependencies.coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
    jest
      .spyOn(dependencies.coreStart.security.serviceAccounts, 'withScopedRequestForWorkload')
      .mockRejectedValue(
        new Error('The workload binding does not match the expected service account.')
      );
    const workflowExecutionRepository = new WorkflowExecutionRepository(
      createMockWorkflowDataClient()
    );
    jest.spyOn(workflowExecutionRepository, 'updateWorkflowExecution').mockResolvedValue(undefined);
    jest.spyOn(workflowExecutionRepository, 'getWorkflowExecutionById').mockResolvedValue({
      isTestRun: false,
      context: {},
      yaml: '',
      scopeStack: [],
      createdAt: '2026-09-22T00:00:00Z',
      startedAt: '2026-09-22T00:00:00Z',
      finishedAt: '',
      error: null,
      cancelRequested: false,
      duration: 0,
      id: 'run-identity-failure',
      workflowId: 'workflow',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      effectiveIdentity: inherited
        ? {
            type: 'service_account',
            id: 'account-a',
            inheritedFrom: {
              workloadId: 'root-parent',
            },
          }
        : undefined,
      workflowDefinition: {
        version: '1',
        name: 'Identity test',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: inherited ? undefined : { run_as: 'account-a' },
      },
    });
    const execution = await workflowExecutionRepository.getWorkflowExecutionById(
      'run-identity-failure',
      'default'
    );
    if (!execution) throw new Error('Missing test execution');
    jest
      .spyOn(workflowExecutionRepository, 'getWorkflowExecutionWithVersion')
      .mockResolvedValue({ execution, seqNo: 1, primaryTerm: 1 });
    jest
      .spyOn(workflowExecutionRepository, 'tryUpdateWorkflowExecutionWithVersion')
      .mockResolvedValue(true);
    const stepExecutionRepository = createMockStepExecutionRepository();
    stepExecutionRepository.markNonTerminalStepsFailed.mockImplementation(async () => {
      expect(
        workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion
      ).not.toHaveBeenCalled();
    });

    await expect(
      resumeWorkflow({
        workflowRunId: 'run-identity-failure',
        spaceId: 'default',
        signal: new AbortController().signal,
        dependencies,
        logger: createMockLogger(),
        config: createMockWorkflowExecutionEngineConfig(),
        fakeRequest: createFakeKibanaRequest(),
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository,
        stepExecutionRepository,
      })
    ).rejects.toThrow('expected service account');

    expect(stepExecutionRepository.markNonTerminalStepsFailed).toHaveBeenCalledWith(
      'run-identity-failure',
      expect.objectContaining({ type: 'ServiceAccountExecutionError' }),
      undefined
    );
    expect(workflowExecutionRepository.tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.FAILED, finishedAt: expect.any(String) }),
      { seqNo: 1, primaryTerm: 1 }
    );
    expect(mockSetupDependencies).not.toHaveBeenCalled();
    expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
  });

  describe('terminal state and resume gating', () => {
    const workflowRunId = 'run-1';
    const spaceId = 'default';
    const logger = loggingSystemMock.create().get();
    const fakeRequest = { headers: {} } as KibanaRequest;
    let dependencies: ReturnType<typeof mockContextDependencies>;
    let mockGetWorkflowExecutionById: jest.Mock;
    let mockGetLastFailedStepContext: jest.Mock;
    let mockGetWorkflowExecutionStatus: jest.Mock;
    let mockGetWorkflowExecution: jest.Mock;
    let mockStateGetWorkflowExecution: jest.Mock;
    const mockWorkflowExecutionRepositoryForResume = createMockWorkflowExecutionRepository();
    const mockStepExecutionRepositoryForResume = createMockStepExecutionRepository();

    /** After a successful loop, `emitWorkflowExecutionFailedEventIfFailed` still runs in `finally`. */
    const nonFailedRuntimeMethods = () => ({
      getWorkflowExecutionStatus: jest.fn().mockReturnValue(ExecutionStatus.COMPLETED),
      getWorkflowExecution: jest.fn().mockReturnValue({
        isTestRun: false,
        status: ExecutionStatus.COMPLETED,
      }),
    });

    beforeEach(() => {
      jest.clearAllMocks();
      dependencies = mockContextDependencies();
      mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
      mockGetLastFailedStepContext = jest.fn().mockReturnValue(undefined);
      mockGetWorkflowExecutionStatus = jest.fn();
      mockGetWorkflowExecution = jest.fn();
      mockStateGetWorkflowExecution = jest
        .fn()
        .mockReturnValue({ status: ExecutionStatus.WAITING });

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          resume: jest.fn().mockResolvedValue(undefined),
          getWorkflowExecutionStatus: mockGetWorkflowExecutionStatus,
          getWorkflowExecution: mockGetWorkflowExecution,
        },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getLastFailedStepContext: mockGetLastFailedStepContext,
          getWorkflowExecution: mockStateGetWorkflowExecution,
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {
          getWorkflowExecutionById: mockGetWorkflowExecutionById,
        },
        esClient: elasticsearchServiceMock.createElasticsearchClient(),
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as never);
    });

    it('does not resume or run loop when execution is already terminal', async () => {
      const resume = jest.fn().mockResolvedValue(undefined);
      const loadSecrets = jest.fn().mockResolvedValue(true);
      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: { resume, ...nonFailedRuntimeMethods() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getWorkflowExecution: () => ({
            status: ExecutionStatus.COMPLETED,
          }),
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        esClient: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {},
        loadSecrets,
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForResume as any,
        stepExecutionRepository: mockStepExecutionRepositoryForResume,
      });

      expect(loadSecrets).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
      expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: 'stepExecutionIds is absent (interrupted before first step)',
        execution: {
          id: workflowRunId,
          workflowId: 'wf-1',
          spaceId,
          status: ExecutionStatus.RUNNING,
          cancelRequested: true,
          cancellationReason: 'User cancelled',
          startedAt: '2025-06-01T12:00:00.000Z',
          currentNodeId: 'step_1',
          stepExecutionIds: undefined,
        },
        persistedSteps: [],
      },
      {
        label: 'currentNodeId is absent with persisted non-terminal step',
        execution: {
          id: workflowRunId,
          workflowId: 'wf-1',
          spaceId,
          status: ExecutionStatus.RUNNING,
          cancelRequested: true,
          cancellationReason: 'User cancelled',
          startedAt: '2025-06-01T12:00:00.000Z',
          currentNodeId: undefined,
          stepExecutionIds: ['step-exec-1', 'step-exec-2'],
        },
        persistedSteps: [
          { id: 'step-exec-1', status: ExecutionStatus.COMPLETED },
          { id: 'step-exec-2', status: ExecutionStatus.RUNNING },
        ],
      },
    ])(
      'finalizes CANCELLED directly without calling resume() or overwriting currentNodeId when cancelled and $label',
      async ({ execution, persistedSteps }) => {
        const resume = jest.fn().mockRejectedValue(new Error('should not be called'));
        const saveState = jest.fn().mockResolvedValue(undefined);
        const cursorStop = jest.fn();
        const eventQueueFlush = jest.fn().mockResolvedValue(undefined);
        const loadSecrets = jest.fn().mockResolvedValue(true);
        const callOrder: string[] = [];
        const getWorkflowExecutionWithVersion = jest.fn().mockResolvedValue({
          execution,
          seqNo: 3,
          primaryTerm: 1,
        });
        const tryUpdateWorkflowExecutionWithVersion = jest.fn().mockImplementation(async () => {
          callOrder.push('tryUpdateWorkflowExecutionWithVersion');
          return true;
        });
        const updateWorkflowExecution = jest.fn().mockImplementation(async () => {
          callOrder.push('clearCleanupPending');
        });
        const getNonTerminalStepExecutionsByWorkflowExecution = jest
          .fn()
          .mockResolvedValue(persistedSteps.filter((step) => !isTerminalStatus(step.status)));
        const bulkUpsertSteps = jest.fn().mockImplementation(async () => {
          callOrder.push('bulkUpsertSteps');
        });

        mockSetupDependencies.mockResolvedValue({
          workflowRuntime: {
            ...nonFailedRuntimeMethods(),
            resume,
            saveState,
            getCurrentNode: () =>
              execution.currentNodeId ? { id: execution.currentNodeId } : null,
            getWorkflowExecution: () => execution,
          },
          workflowExecutionCursor: { stop: cursorStop },
          stepExecutionRuntimeFactory: {},
          workflowExecutionState: {
            getWorkflowExecution: () => execution,
          },
          eventQueue: { flush: eventQueueFlush },
          workflowLogger: {},
          nodesFactory: {},
          workflowExecutionGraph: {
            getNode: (id: string) => (id === 'step_1' ? { id: 'step_1' } : undefined),
          },
          esClient: {},
          workflowTaskManager: {
            removeTasksForExecution: jest.fn().mockResolvedValue(undefined),
          },
          workflowExecutionRepository: {},
          loadSecrets,
        } as never);

        const signal = new AbortController().signal;
        await resumeWorkflow({
          workflowRunId,
          spaceId,
          signal,
          dependencies,
          logger: logger as Logger,
          config: { logging: { console: false } } as never,
          fakeRequest,
          workflowsExecutionEngine: mockWorkflowExecutionEngine,
          workflowExecutionRepository: {
            ...mockWorkflowExecutionRepositoryForResume,
            getWorkflowExecutionWithVersion,
            tryUpdateWorkflowExecutionWithVersion,
            updateWorkflowExecution,
          } as any,
          stepExecutionRepository: {
            ...mockStepExecutionRepositoryForResume,
            getNonTerminalStepExecutionsByWorkflowExecution,
            bulkUpsert: bulkUpsertSteps,
          } as any,
        });

        expect(resume).not.toHaveBeenCalled();
        expect(loadSecrets).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
        expect(saveState).not.toHaveBeenCalled();
        expect(cursorStop).toHaveBeenCalled();
        expect(getNonTerminalStepExecutionsByWorkflowExecution).toHaveBeenCalledWith(
          workflowRunId,
          execution.stepExecutionIds,
          { signal }
        );

        if (persistedSteps.length > 0) {
          expect(bulkUpsertSteps).toHaveBeenCalledWith([
            {
              id: 'step-exec-2',
              status: ExecutionStatus.CANCELLED,
              error: {
                type: 'WorkflowCancelled',
                message: 'User cancelled',
              },
              finishedAt: expect.any(String),
            },
          ]);
          expect(callOrder).toEqual([
            'tryUpdateWorkflowExecutionWithVersion',
            'bulkUpsertSteps',
            'clearCleanupPending',
          ]);
        } else {
          expect(bulkUpsertSteps).not.toHaveBeenCalled();
          expect(callOrder).toEqual([
            'tryUpdateWorkflowExecutionWithVersion',
            'clearCleanupPending',
          ]);
        }

        expect(tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledWith(
          {
            id: workflowRunId,
            status: ExecutionStatus.CANCELLED,
            finishedAt: expect.any(String),
            duration: expect.any(Number),
            context: { cancellationCleanupPending: true },
          },
          { seqNo: 3, primaryTerm: 1 }
        );
        expect(tryUpdateWorkflowExecutionWithVersion.mock.calls[0][0]).not.toHaveProperty(
          'currentNodeId'
        );
        expect(updateWorkflowExecution).toHaveBeenCalledWith({
          id: workflowRunId,
          context: { cancellationCleanupPending: false },
        });
        expect(eventQueueFlush).toHaveBeenCalled();
      }
    );

    it('wins parent ownership first, then cancels synchronous workflow.execute child, closes steps, and clears cleanup marker', async () => {
      const execution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.RUNNING,
        cancelRequested: true,
        cancellationReason: 'Parent cancelled',
        startedAt: '2025-06-01T12:00:00.000Z',
        currentNodeId: undefined,
        stepExecutionIds: ['step-child-1'],
      };
      const callOrder: string[] = [];
      const cancelWorkflowExecution = jest.fn().mockImplementation(async () => {
        callOrder.push('cancelChild');
      });
      const bulkUpsertSteps = jest.fn().mockImplementation(async () => {
        callOrder.push('bulkUpsertSteps');
      });
      const getWorkflowExecutionWithVersion = jest.fn().mockResolvedValue({
        execution,
        seqNo: 4,
        primaryTerm: 1,
      });
      const tryUpdateWorkflowExecutionWithVersion = jest.fn().mockImplementation(async () => {
        callOrder.push('tryUpdateWorkflowExecutionWithVersion');
        return true;
      });
      const updateWorkflowExecution = jest.fn().mockImplementation(async () => {
        callOrder.push('clearCleanupPending');
      });

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          ...nonFailedRuntimeMethods(),
          resume: jest.fn().mockRejectedValue(new Error('should not be called')),
          saveState: jest.fn(),
          getCurrentNode: () => null,
          getWorkflowExecution: () => execution,
        },
        workflowExecutionCursor: { stop: jest.fn() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: { getWorkflowExecution: () => execution },
        eventQueue: { flush: jest.fn().mockResolvedValue(undefined) },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: { getNode: () => undefined },
        esClient: {},
        workflowTaskManager: {
          removeTasksForExecution: jest.fn().mockResolvedValue(undefined),
        },
        workflowExecutionRepository: {},
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: {
          ...mockWorkflowExecutionEngine,
          cancelWorkflowExecution,
        } as any,
        workflowExecutionRepository: {
          ...mockWorkflowExecutionRepositoryForResume,
          getWorkflowExecutionWithVersion,
          tryUpdateWorkflowExecutionWithVersion,
          updateWorkflowExecution,
        } as any,
        stepExecutionRepository: {
          ...mockStepExecutionRepositoryForResume,
          getNonTerminalStepExecutionsByWorkflowExecution: jest.fn().mockResolvedValue([
            {
              id: 'step-child-1',
              stepType: WORKFLOW_EXECUTE_STEP_TYPE,
              status: ExecutionStatus.WAITING_FOR_CHILD,
              state: { executionId: 'child-exec-1' },
            },
          ]),
          bulkUpsert: bulkUpsertSteps,
        } as any,
      });

      expect(cancelWorkflowExecution).toHaveBeenCalledWith('child-exec-1', spaceId, fakeRequest);
      expect(callOrder).toEqual([
        'tryUpdateWorkflowExecutionWithVersion',
        'cancelChild',
        'bulkUpsertSteps',
        'clearCleanupPending',
      ]);
    });

    it('keeps cancellationCleanupPending true on transient child error and resumes cleanup on retry', async () => {
      const runningExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.RUNNING,
        cancelRequested: true,
        cancellationReason: 'Parent cancelled',
        startedAt: '2025-06-01T12:00:00.000Z',
        currentNodeId: undefined,
        stepExecutionIds: ['step-child-1'],
      };
      const ownedPendingCleanupExecution = {
        ...runningExecution,
        status: ExecutionStatus.CANCELLED,
        finishedAt: '2025-06-01T12:01:00.000Z',
        context: { cancellationCleanupPending: true },
      };
      const cancelWorkflowExecution = jest
        .fn()
        .mockRejectedValueOnce(new Error('transient ES error'))
        .mockResolvedValueOnce(undefined);
      const bulkUpsertSteps = jest.fn().mockResolvedValue(undefined);
      const getWorkflowExecutionWithVersion = jest
        .fn()
        .mockResolvedValueOnce({ execution: runningExecution, seqNo: 5, primaryTerm: 1 })
        .mockResolvedValueOnce({
          execution: ownedPendingCleanupExecution,
          seqNo: 6,
          primaryTerm: 1,
        });
      const tryUpdateWorkflowExecutionWithVersion = jest.fn().mockResolvedValue(true);
      const updateWorkflowExecution = jest.fn().mockResolvedValue(undefined);

      const buildDeps = (execution: typeof runningExecution) => ({
        workflowRuntime: {
          ...nonFailedRuntimeMethods(),
          resume: jest.fn().mockRejectedValue(new Error('should not be called')),
          saveState: jest.fn(),
          getCurrentNode: () => null,
          getWorkflowExecution: () => execution,
        },
        workflowExecutionCursor: { stop: jest.fn() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: { getWorkflowExecution: () => execution },
        eventQueue: { flush: jest.fn().mockResolvedValue(undefined) },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: { getNode: () => undefined },
        esClient: {},
        workflowTaskManager: {
          removeTasksForExecution: jest.fn().mockResolvedValue(undefined),
        },
        workflowExecutionRepository: {},
        loadSecrets: jest.fn().mockResolvedValue(true),
      });

      const sharedRepos = {
        workflowsExecutionEngine: {
          ...mockWorkflowExecutionEngine,
          cancelWorkflowExecution,
        } as any,
        workflowExecutionRepository: {
          ...mockWorkflowExecutionRepositoryForResume,
          getWorkflowExecutionWithVersion,
          tryUpdateWorkflowExecutionWithVersion,
          updateWorkflowExecution,
        } as any,
        stepExecutionRepository: {
          ...mockStepExecutionRepositoryForResume,
          getNonTerminalStepExecutionsByWorkflowExecution: jest.fn().mockResolvedValue([
            {
              id: 'step-child-1',
              stepType: WORKFLOW_EXECUTE_STEP_TYPE,
              status: ExecutionStatus.WAITING_FOR_CHILD,
              state: { executionId: 'child-exec-1' },
            },
          ]),
          bulkUpsert: bulkUpsertSteps,
        } as any,
      };

      // Attempt 1: owns parent with cancellationCleanupPending: true, then fails on child cancel.
      mockSetupDependencies.mockResolvedValueOnce(buildDeps(runningExecution) as never);
      await expect(
        resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          dependencies,
          logger: logger as Logger,
          config: { logging: { console: false } } as never,
          fakeRequest,
          ...sharedRepos,
        })
      ).rejects.toThrow('transient ES error');

      expect(tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledTimes(1);
      expect(bulkUpsertSteps).not.toHaveBeenCalled();
      expect(updateWorkflowExecution).not.toHaveBeenCalled();

      // Attempt 2: resumes pending cleanup without re-writing parent status, cancels child & step, clears flag.
      mockSetupDependencies.mockResolvedValueOnce(buildDeps(ownedPendingCleanupExecution) as never);
      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        ...sharedRepos,
      });

      expect(tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledTimes(1);
      expect(cancelWorkflowExecution).toHaveBeenCalledTimes(2);
      expect(bulkUpsertSteps).toHaveBeenCalledTimes(1);
      expect(updateWorkflowExecution).toHaveBeenCalledWith({
        id: workflowRunId,
        context: { cancellationCleanupPending: false },
      });
    });

    it('does not overwrite parent, steps, or child when execution concurrently becomes COMPLETED', async () => {
      const staleExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.RUNNING,
        cancelRequested: true,
        cancellationReason: 'User cancelled',
        startedAt: '2025-06-01T12:00:00.000Z',
        currentNodeId: undefined,
        stepExecutionIds: ['step-child-1'],
      };
      const completedExecution = {
        ...staleExecution,
        status: ExecutionStatus.COMPLETED,
        finishedAt: '2025-06-01T12:01:00.000Z',
      };
      const getWorkflowExecutionWithVersion = jest
        .fn()
        .mockResolvedValueOnce({ execution: staleExecution, seqNo: 5, primaryTerm: 1 })
        .mockResolvedValueOnce({ execution: completedExecution, seqNo: 6, primaryTerm: 1 });
      const tryUpdateWorkflowExecutionWithVersion = jest.fn().mockResolvedValueOnce(false);
      const cancelWorkflowExecution = jest.fn().mockResolvedValue(undefined);
      const getNonTerminalStepExecutionsByWorkflowExecution = jest.fn().mockResolvedValue([
        {
          id: 'step-child-1',
          stepType: WORKFLOW_EXECUTE_STEP_TYPE,
          status: ExecutionStatus.WAITING_FOR_CHILD,
          state: { executionId: 'child-exec-1' },
        },
      ]);
      const bulkUpsertSteps = jest.fn().mockResolvedValue(undefined);

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          ...nonFailedRuntimeMethods(),
          resume: jest.fn().mockRejectedValue(new Error('should not be called')),
          saveState: jest.fn(),
          getCurrentNode: () => null,
          getWorkflowExecution: () => staleExecution,
        },
        workflowExecutionCursor: { stop: jest.fn() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: { getWorkflowExecution: () => staleExecution },
        eventQueue: { flush: jest.fn().mockResolvedValue(undefined) },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: { getNode: () => undefined },
        esClient: {},
        workflowTaskManager: {
          removeTasksForExecution: jest.fn().mockResolvedValue(undefined),
        },
        workflowExecutionRepository: {},
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: {
          ...mockWorkflowExecutionEngine,
          cancelWorkflowExecution,
        } as any,
        workflowExecutionRepository: {
          ...mockWorkflowExecutionRepositoryForResume,
          getWorkflowExecutionWithVersion,
          tryUpdateWorkflowExecutionWithVersion,
        } as any,
        stepExecutionRepository: {
          ...mockStepExecutionRepositoryForResume,
          getNonTerminalStepExecutionsByWorkflowExecution,
          bulkUpsert: bulkUpsertSteps,
        } as any,
      });

      expect(getWorkflowExecutionWithVersion).toHaveBeenCalledTimes(2);
      expect(tryUpdateWorkflowExecutionWithVersion).toHaveBeenCalledTimes(1);
      expect(getNonTerminalStepExecutionsByWorkflowExecution).not.toHaveBeenCalled();
      expect(cancelWorkflowExecution).not.toHaveBeenCalled();
      expect(bulkUpsertSteps).not.toHaveBeenCalled();
    });

    it('does not write terminal status when the AbortSignal fires during the version read', async () => {
      const controller = new AbortController();
      const execution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.RUNNING,
        cancelRequested: true,
        cancellationReason: 'User cancelled',
        startedAt: '2025-06-01T12:00:00.000Z',
        currentNodeId: undefined,
        stepExecutionIds: ['step-exec-1'],
      };
      const getWorkflowExecutionWithVersion = jest.fn().mockImplementationOnce(async () => {
        controller.abort();
        return { execution, seqNo: 5, primaryTerm: 1 };
      });
      const tryUpdateWorkflowExecutionWithVersion = jest.fn().mockResolvedValue(true);

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          ...nonFailedRuntimeMethods(),
          resume: jest.fn().mockRejectedValue(new Error('should not be called')),
          saveState: jest.fn(),
          getCurrentNode: () => null,
          getWorkflowExecution: () => execution,
        },
        workflowExecutionCursor: { stop: jest.fn() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: { getWorkflowExecution: () => execution },
        eventQueue: { flush: jest.fn().mockResolvedValue(undefined) },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: { getNode: () => undefined },
        esClient: {},
        workflowTaskManager: {
          removeTasksForExecution: jest.fn().mockResolvedValue(undefined),
        },
        workflowExecutionRepository: {},
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as never);

      await expect(
        resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: controller.signal,
          dependencies,
          logger: logger as Logger,
          config: { logging: { console: false } } as never,
          fakeRequest,
          workflowsExecutionEngine: mockWorkflowExecutionEngine,
          workflowExecutionRepository: {
            ...mockWorkflowExecutionRepositoryForResume,
            getWorkflowExecutionWithVersion,
            tryUpdateWorkflowExecutionWithVersion,
          } as any,
          stepExecutionRepository: mockStepExecutionRepositoryForResume,
        })
      ).rejects.toMatchObject({ name: 'AbortError' });

      expect(tryUpdateWorkflowExecutionWithVersion).not.toHaveBeenCalled();
    });

    it.each([undefined, '10s'])(
      'defers a late notification to the next wait or timeout deadline (%s)',
      async (timeout) => {
        const startedAt = new Date();
        const retryAt = new Date(startedAt.getTime() + 60_000);
        const expectedRetryAt = timeout ? new Date(startedAt.getTime() + 10_000) : retryAt;
        const resume = jest.fn();
        const loadSecrets = jest.fn().mockResolvedValue(true);
        // Step metadata is only available after load(); returning resumeAt earlier
        // would hide a missing early-resume load.
        let stepDocsLoaded = false;
        const load = jest.fn().mockImplementation(async () => {
          stepDocsLoaded = true;
        });
        mockSetupDependencies.mockResolvedValue({
          workflowRuntime: { resume, getCurrentNode: () => ({ type: 'wait', stepId: 'pause' }) },
          workflowExecutionGraph: { getWorkflowLevelTimeout: () => timeout },
          workflowExecutionCursor: { currentStackFrames: [] },
          workflowExecutionState: {
            load,
            getWorkflowExecution: () => ({
              status: ExecutionStatus.WAITING,
              currentNodeId: 'pause',
              startedAt: startedAt.toISOString(),
            }),
            getLatestStepExecution: () =>
              stepDocsLoaded ? { state: { resumeAt: retryAt.toISOString() } } : undefined,
          },
          loadSecrets,
        } as never);
        const result = await resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          dependencies,
          logger,
          config: createMockWorkflowExecutionEngineConfig(),
          fakeRequest,
          workflowsExecutionEngine: mockWorkflowExecutionEngine,
          workflowExecutionRepository: new WorkflowExecutionRepository(
            Object.assign(createMockWorkflowDataClient(), {
              getByIds: jest.fn().mockResolvedValue({
                items: [{ document: { id: workflowRunId, workflowId: 'workflow', spaceId } }],
              }),
            })
          ),
          stepExecutionRepository: mockStepExecutionRepositoryForResume,
        });
        expect(load).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ retryAt: expectedRetryAt });
        expect(loadSecrets).not.toHaveBeenCalled();
        expect(resume).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      }
    );

    it('defers a HITL notification using persisted dynamicTimeout, not the YAML template', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
        const startedAt = '2025-06-01T12:00:00.000Z';
        const resume = jest.fn();
        const loadSecrets = jest.fn().mockResolvedValue(true);
        let stepDocsLoaded = false;
        const load = jest.fn().mockImplementation(async () => {
          stepDocsLoaded = true;
        });
        mockSetupDependencies.mockResolvedValue({
          workflowRuntime: {
            resume,
            getCurrentNode: () => ({
              type: 'waitForApproval',
              stepId: 'await_decision',
              configuration: { timeout: "{{ inputs.expiresIn | default: '72h' }}" },
            }),
          },
          workflowExecutionGraph: {
            getWorkflowLevelTimeout: () => undefined,
            getNode: () => undefined,
          },
          workflowExecutionCursor: { currentStackFrames: [] },
          workflowExecutionState: {
            load,
            getWorkflowExecution: () => ({
              status: ExecutionStatus.WAITING_FOR_INPUT,
              currentNodeId: 'await_decision',
              startedAt,
            }),
            getLatestStepExecution: () =>
              stepDocsLoaded
                ? {
                    startedAt,
                    state: { [DYNAMIC_TIMEOUT_STATE_KEY]: '30s' },
                  }
                : undefined,
          },
          loadSecrets,
        } as never);

        const result = await resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          dependencies,
          logger,
          config: createMockWorkflowExecutionEngineConfig(),
          fakeRequest,
          workflowsExecutionEngine: mockWorkflowExecutionEngine,
          workflowExecutionRepository: new WorkflowExecutionRepository(
            Object.assign(createMockWorkflowDataClient(), {
              getByIds: jest.fn().mockResolvedValue({
                items: [{ document: { id: workflowRunId, workflowId: 'workflow', spaceId } }],
              }),
            })
          ),
          stepExecutionRepository: mockStepExecutionRepositoryForResume,
        });

        expect(load).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ retryAt: new Date('2025-06-01T12:00:30.000Z') });
        expect(loadSecrets).not.toHaveBeenCalled();
        expect(resume).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('runs resume and loop when execution is not terminal', async () => {
      const resume = jest.fn().mockResolvedValue(undefined);
      const loadSecrets = jest.fn().mockResolvedValue(true);
      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          resume,
          ...nonFailedRuntimeMethods(),
        },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getWorkflowExecution: () => ({
            status: ExecutionStatus.WAITING,
          }),
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        esClient: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {
          getWorkflowExecutionById: jest.fn().mockResolvedValue(null),
        },
        loadSecrets,
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForResume as any,
        stepExecutionRepository: mockStepExecutionRepositoryForResume,
      });

      expect(loadSecrets).toHaveBeenCalledTimes(1);
      expect(resume).toHaveBeenCalledTimes(1);
      expect(mockWorkflowExecutionLoop).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['FAILED', ExecutionStatus.FAILED],
      ['CANCELLED', ExecutionStatus.CANCELLED],
      ['SKIPPED', ExecutionStatus.SKIPPED],
      ['COMPLETED', ExecutionStatus.COMPLETED],
      ['TIMED_OUT', ExecutionStatus.TIMED_OUT],
    ] as const)('skips resume when already %s (stale TM / duplicate resume)', async (_, status) => {
      const resume = jest.fn().mockResolvedValue(undefined);
      const loadSecrets = jest.fn().mockResolvedValue(true);
      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: { resume, ...nonFailedRuntimeMethods() },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getWorkflowExecution: () => ({ status }),
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        esClient: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {},
        loadSecrets,
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForResume as any,
        stepExecutionRepository: mockStepExecutionRepositoryForResume,
      });

      expect(loadSecrets).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
      expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
    });

    describe('a stored HITL response', () => {
      const stamp = { resumedBy: 'analyst', resumedAt: '2026-10-20T16:00:48.350Z' };
      const resumeWith = async (context: Record<string, unknown>, taken: boolean) => {
        const resume = jest.fn().mockResolvedValue(undefined);
        const loadSecrets = jest.fn().mockResolvedValue(true);
        mockSetupDependencies.mockResolvedValue({
          workflowRuntime: { resume, ...nonFailedRuntimeMethods() },
          stepExecutionRuntimeFactory: {},
          workflowExecutionState: {
            getWorkflowExecution: () => ({
              status: ExecutionStatus.WAITING_FOR_INPUT,
              context: { resumeInput: { approved: true }, ...context },
            }),
          },
          workflowLogger: {},
          nodesFactory: {},
          workflowExecutionGraph: {},
          esClient: {},
          workflowTaskManager: {},
          workflowExecutionRepository: {
            getWorkflowExecutionById: jest.fn().mockResolvedValue(null),
          },
          loadSecrets,
        } as never);
        const workflowExecutionRepository = {
          ...mockWorkflowExecutionRepositoryForResume,
          tryTakeResumeInput: jest.fn().mockResolvedValue(taken),
        };

        const result = await resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          dependencies,
          logger: logger as Logger,
          config: { logging: { console: false } } as never,
          fakeRequest,
          workflowsExecutionEngine: mockWorkflowExecutionEngine,
          workflowExecutionRepository: workflowExecutionRepository as any,
          stepExecutionRepository: mockStepExecutionRepositoryForResume,
        });
        return {
          result,
          resume,
          loadSecrets,
          tryTakeResumeInput: workflowExecutionRepository.tryTakeResumeInput,
        };
      };

      it('is marked as taken before the workflow resumes', async () => {
        const { resume, tryTakeResumeInput } = await resumeWith(stamp, true);

        expect(tryTakeResumeInput).toHaveBeenCalledWith({
          workflowExecutionId: workflowRunId,
          spaceId,
          ...stamp,
        });
        expect(resume).toHaveBeenCalledTimes(1);
        expect(mockWorkflowExecutionLoop).toHaveBeenCalledTimes(1);
      });

      it('is not applied when it was taken back, and the run is retried shortly', async () => {
        const before = Date.now();

        const { result, resume, loadSecrets } = await resumeWith(stamp, false);

        expect(result.retryAt?.getTime()).toBeGreaterThanOrEqual(before + 1_000);
        expect(loadSecrets).not.toHaveBeenCalled();
        expect(resume).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      });

      it('is applied as before when it carries no stamp', async () => {
        const { resume, tryTakeResumeInput } = await resumeWith({}, false);

        expect(tryTakeResumeInput).not.toHaveBeenCalled();
        expect(resume).toHaveBeenCalledTimes(1);
      });
    });

    it('runs resume when status is RUNNING (e.g. mid-loop)', async () => {
      const resume = jest.fn().mockResolvedValue(undefined);
      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          resume,
          ...nonFailedRuntimeMethods(),
        },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getWorkflowExecution: () => ({
            status: ExecutionStatus.RUNNING,
          }),
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        esClient: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {
          getWorkflowExecutionById: jest.fn().mockResolvedValue(null),
        },
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as never);

      await resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: new AbortController().signal,
        dependencies,
        logger: logger as Logger,
        config: { logging: { console: false } } as never,
        fakeRequest,
        workflowsExecutionEngine: mockWorkflowExecutionEngine,
        workflowExecutionRepository: mockWorkflowExecutionRepositoryForResume as any,
        stepExecutionRepository: mockStepExecutionRepositoryForResume,
      });

      expect(resume).toHaveBeenCalledTimes(1);
      expect(mockWorkflowExecutionLoop).toHaveBeenCalledTimes(1);
    });
  });

  describe('wiring / metering', () => {
    const workflowRunId = 'test-workflow-run-id';
    const spaceId = 'default';

    let dependencies: ReturnType<typeof mockContextDependencies>;
    let fakeRequest: KibanaRequest;
    let logger: Logger;
    let taskAbortController: AbortController;
    let workflowRuntime: ReturnType<typeof createMockWorkflowRuntime>;
    let workflowExecutionRepository: ReturnType<typeof createMockWorkflowExecutionRepository>;
    let stepExecutionRepository: ReturnType<typeof createMockStepExecutionRepository>;
    let mockLoadSecrets: jest.Mock;

    const mockConfig = createMockWorkflowExecutionEngineConfig();

    const resumeWorkflowWithDefaults = (overrides?: {
      meteringService?: WorkflowsMeteringService;
      workflowsExecutionEngine?: WorkflowsExecutionEnginePluginStart;
    }) =>
      resumeWorkflow({
        workflowRunId,
        spaceId,
        signal: taskAbortController.signal,
        logger,
        config: mockConfig,
        fakeRequest,
        dependencies,
        meteringService: overrides?.meteringService,
        workflowsExecutionEngine:
          overrides?.workflowsExecutionEngine ?? mockWorkflowExecutionEngine,
        workflowExecutionRepository: workflowExecutionRepository as any,
        stepExecutionRepository,
      });

    beforeEach(() => {
      jest.clearAllMocks();

      dependencies = mockContextDependencies();
      fakeRequest = createFakeKibanaRequest();
      logger = createMockLogger();
      taskAbortController = new AbortController();

      workflowRuntime = createMockWorkflowRuntime();
      workflowExecutionRepository = createMockWorkflowExecutionRepository();
      stepExecutionRepository = createMockStepExecutionRepository();
      mockLoadSecrets = jest.fn().mockResolvedValue(true);

      mockSetupDependencies.mockResolvedValue(
        buildMockSetupDependenciesReturn({
          workflowRuntime,
          workflowExecutionRepository,
          loadSecrets: mockLoadSecrets,
        })
      );

      mockWorkflowExecutionLoop.mockResolvedValue(undefined);
    });

    describe('happy path / wiring', () => {
      it('calls setupDependencies with default workflowsExecutionEngine', async () => {
        await resumeWorkflowWithDefaults();

        expect(mockSetupDependencies).toHaveBeenCalledWith(
          workflowRunId,
          spaceId,
          logger,
          mockConfig,
          dependencies,
          workflowExecutionRepository,
          stepExecutionRepository,
          fakeRequest,
          mockWorkflowExecutionEngine
        );
      });

      it('forwards workflowsExecutionEngine to setupDependencies when provided', async () => {
        const workflowsExecutionEngine = {
          triggerEvents: {
            emitEvent: jest.fn().mockResolvedValue(undefined),
            isEnabled: true,
            isLogEventsEnabled: true,
            maxEventChainDepth: 10,
          },
        } as unknown as WorkflowsExecutionEnginePluginStart;

        await resumeWorkflowWithDefaults({ workflowsExecutionEngine });

        expect(mockSetupDependencies).toHaveBeenCalledWith(
          workflowRunId,
          spaceId,
          logger,
          mockConfig,
          dependencies,
          workflowExecutionRepository,
          stepExecutionRepository,
          fakeRequest,
          workflowsExecutionEngine
        );
      });

      it('calls workflowRuntime.resume then workflowExecutionLoop in order', async () => {
        await resumeWorkflowWithDefaults();

        expect(workflowRuntime.resume).toHaveBeenCalledTimes(1);
        expect(workflowRuntime.start).not.toHaveBeenCalled();
        expect(mockWorkflowExecutionLoop).toHaveBeenCalledTimes(1);
        expect(workflowRuntime.resume.mock.invocationCallOrder[0]).toBeLessThan(
          mockWorkflowExecutionLoop.mock.invocationCallOrder[0]!
        );
      });

      it('passes all setupDependencies outputs and context into workflowExecutionLoop', async () => {
        await resumeWorkflowWithDefaults();

        expect(mockWorkflowExecutionLoop).toHaveBeenCalledWith(
          getExpectedWorkflowExecutionLoopCallArgs({
            workflowRuntime,
            workflowExecutionRepository,
            dependencies,
            fakeRequest,
            signal: taskAbortController.signal,
          })
        );
      });
    });

    describe('workflowRuntime.resume() and loop errors', () => {
      it('propagates error when workflowRuntime.resume rejects', async () => {
        workflowRuntime.resume.mockRejectedValue(new Error('resume failed'));

        await expect(resumeWorkflowWithDefaults()).rejects.toThrow('resume failed');
        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
      });

      it('propagates error from workflowExecutionLoop', async () => {
        mockWorkflowExecutionLoop.mockRejectedValue(new Error('loop failed'));

        await expect(resumeWorkflowWithDefaults()).rejects.toThrow('loop failed');
      });
    });

    describe('metering', () => {
      const finalExecution = {
        id: workflowRunId,
        workflowId: 'wf',
        spaceId,
        status: ExecutionStatus.COMPLETED,
      };

      it('does not report metering when meteringService is omitted but still loads execution after loop', async () => {
        await resumeWorkflowWithDefaults();

        expect(workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
          workflowRunId,
          spaceId
        );
      });

      it('ends the run without a rethrow when its secrets cannot be read, and cleans up', async () => {
        mockLoadSecrets.mockResolvedValueOnce(false);
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;
        const failedExecution = {
          workflowId: 'workflow',
          spaceId: 'default',
          status: ExecutionStatus.FAILED,
        };
        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ ...failedExecution, status: ExecutionStatus.WAITING })
          .mockResolvedValue(failedExecution);

        await expect(resumeWorkflowWithDefaults({ meteringService })).resolves.toEqual({});

        expect(mockWorkflowExecutionLoop).not.toHaveBeenCalled();
        expect(reportWorkflowExecution).toHaveBeenCalledWith(
          failedExecution,
          dependencies.cloudSetup
        );
      });

      it('calls reportWorkflowExecution when final execution exists', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ ...finalExecution, status: ExecutionStatus.WAITING })
          .mockResolvedValue(finalExecution);

        await resumeWorkflowWithDefaults({ meteringService });

        expect(reportWorkflowExecution).toHaveBeenCalledTimes(1);
        expect(reportWorkflowExecution).toHaveBeenCalledWith(
          finalExecution,
          dependencies.cloudSetup
        );
      });

      it('does not call reportWorkflowExecution when getWorkflowExecutionById returns null', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ workflowId: 'workflow', spaceId: 'default' })
          .mockResolvedValue(null);

        await resumeWorkflowWithDefaults({ meteringService });

        expect(reportWorkflowExecution).not.toHaveBeenCalled();
      });

      it('logs warn and resolves when getWorkflowExecutionById throws in metering block', async () => {
        const reportWorkflowExecution = jest.fn().mockResolvedValue(undefined);
        const meteringService = { reportWorkflowExecution } as unknown as WorkflowsMeteringService;

        workflowExecutionRepository.getWorkflowExecutionById
          .mockResolvedValueOnce({ workflowId: 'workflow', spaceId: 'default' })
          .mockRejectedValue(new Error('fetch failed'));

        await expect(resumeWorkflowWithDefaults({ meteringService })).resolves.toEqual({});

        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            `Failed to fetch execution after loop (execution=${workflowRunId}): fetch failed`
          )
        );
        expect(reportWorkflowExecution).not.toHaveBeenCalled();
      });
    });
  });

  describe('workflow_execution_failed event emission', () => {
    const workflowRunId = 'run-1';
    const spaceId = 'default';
    const logger = loggingSystemMock.create().get();
    const fakeRequest = { headers: {} } as KibanaRequest;
    let dependencies: ReturnType<typeof mockContextDependencies>;
    let mockGetWorkflowExecutionById: jest.Mock;
    let mockGetLastFailedStepContext: jest.Mock;
    let mockGetWorkflowExecutionStatus: jest.Mock;
    let mockGetWorkflowExecution: jest.Mock;
    let mockGetWorkflowExecutionFromState: jest.Mock;

    const mockWorkflowExecutionEngineEmit = workflowsExecutionEngineMock.createStart();
    const mockWorkflowExecutionRepositoryForEmit = createMockWorkflowExecutionRepository();
    const mockStepExecutionRepositoryForEmit = createMockStepExecutionRepository();

    beforeEach(() => {
      jest.clearAllMocks();
      dependencies = mockContextDependencies();
      mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
      mockGetLastFailedStepContext = jest.fn().mockReturnValue(undefined);
      mockGetWorkflowExecutionStatus = jest.fn();
      mockGetWorkflowExecution = jest.fn();
      mockGetWorkflowExecutionFromState = jest.fn().mockReturnValue({
        status: ExecutionStatus.WAITING,
      });

      mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent.mockClear();
      mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent.mockResolvedValue(undefined);

      mockSetupDependencies.mockResolvedValue({
        workflowRuntime: {
          resume: jest.fn().mockResolvedValue(undefined),
          getWorkflowExecutionStatus: mockGetWorkflowExecutionStatus,
          getWorkflowExecution: mockGetWorkflowExecution,
        },
        stepExecutionRuntimeFactory: {},
        workflowExecutionState: {
          getLastFailedStepContext: mockGetLastFailedStepContext,
          getWorkflowExecution: mockGetWorkflowExecutionFromState,
        },
        workflowLogger: {},
        nodesFactory: {},
        workflowExecutionGraph: {},
        workflowTaskManager: {},
        workflowExecutionRepository: {
          getWorkflowExecutionById: mockGetWorkflowExecutionById,
        },
        esClient: elasticsearchServiceMock.createElasticsearchClient(),
        loadSecrets: jest.fn().mockResolvedValue(true),
      } as any);
    });

    it('emits workflow_execution_failed event when resumed execution fails', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Step failed'));

      const failedExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.FAILED,
        isTestRun: false,
        workflowDefinition: { name: 'Resumed Workflow', steps: [] },
        error: { type: 'Error', message: 'Step failed' },
        createdAt: '2024-01-01T10:00:00.000Z',
        finishedAt: '2024-01-01T10:05:00.000Z',
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.FAILED);
      mockGetWorkflowExecution.mockReturnValue(failedExecution);
      mockGetWorkflowExecutionById.mockResolvedValue(failedExecution);
      mockGetLastFailedStepContext.mockReturnValue({
        stepId: 'step_1',
        stepName: 'Resume step',
        stepExecutionId: 'se-1',
      });

      await expect(
        resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineEmit,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Step failed');

      expect(mockGetWorkflowExecutionStatus).toHaveBeenCalled();
      expect(mockGetWorkflowExecution).toHaveBeenCalled();
      expect(mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
      expect(mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent).toHaveBeenCalledWith({
        triggerId: WORKFLOW_EXECUTION_FAILED_TRIGGER_ID,
        payload: expect.objectContaining({
          workflow: expect.objectContaining({
            id: 'wf-1',
            name: 'Resumed Workflow',
            isErrorHandler: false,
          }),
          error: expect.objectContaining({
            message: 'Step failed',
            stepId: 'step_1',
            stepName: 'Resume step',
          }),
        }),
        request: fakeRequest,
      });
    });

    it('emits workflow_execution_failed with no step fields when failure was not due to a step', async () => {
      mockWorkflowExecutionLoop.mockRejectedValueOnce(new Error('Runtime error'));

      const failedExecution = {
        id: workflowRunId,
        workflowId: 'wf-1',
        spaceId,
        status: ExecutionStatus.FAILED,
        isTestRun: false,
        workflowDefinition: { name: 'Resumed Workflow', steps: [] },
        error: { type: 'Error', message: 'Runtime error' },
        createdAt: '2024-01-01T10:00:00.000Z',
        finishedAt: '2024-01-01T10:05:00.000Z',
        triggeredBy: 'manual',
      };
      mockGetWorkflowExecutionStatus.mockReturnValue(ExecutionStatus.FAILED);
      mockGetWorkflowExecution.mockReturnValue(failedExecution);
      mockGetWorkflowExecutionById.mockResolvedValue(failedExecution);
      mockGetLastFailedStepContext.mockReturnValue(undefined);

      await expect(
        resumeWorkflow({
          workflowRunId,
          spaceId,
          signal: new AbortController().signal,
          logger: logger as Logger,
          config: { logging: { console: false } } as any,
          fakeRequest,
          dependencies,
          workflowsExecutionEngine: mockWorkflowExecutionEngineEmit,
          workflowExecutionRepository: mockWorkflowExecutionRepositoryForEmit as any,
          stepExecutionRepository: mockStepExecutionRepositoryForEmit,
        })
      ).rejects.toThrow('Runtime error');

      expect(mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent).toHaveBeenCalledTimes(1);
      const emittedPayload =
        mockWorkflowExecutionEngineEmit.triggerEvents.emitEvent.mock.calls[0]![0].payload;
      expect(emittedPayload.error.message).toBe('Runtime error');
      expect(emittedPayload.error).not.toHaveProperty('stepId');
      expect(emittedPayload.error).not.toHaveProperty('stepName');
    });
  });
});
