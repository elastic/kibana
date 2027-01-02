/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ExecutionStatus,
  WORKFLOW_EXECUTE_ASYNC_STEP_TYPE,
  WORKFLOW_EXECUTE_STEP_TYPE,
} from '@kbn/workflows';
import {
  ensureWorkflowIdleTimeoutResumeAfterLoop,
  getWorkflowIdleTimeoutResumeAtAfterLoop,
  handleExecutionDelay,
} from './handle_execution_delay';
import { ResumeTaskSchedulingError } from './resume_task_scheduling_error';
import type { WorkflowExecutionLoopParams } from './types';
import { DEFAULT_WORKFLOW_TIMEOUT } from '../default_workflow_settings';
import {
  createMockWorkflowExecutionCursor,
  type MockWorkflowExecutionCursorOptions,
} from '../workflow_context_manager/mocks/workflow_execution_cursor.mock';
import type { StepExecutionRuntime } from '../workflow_context_manager/step_execution_runtime';
const makeParams = (
  cursorOptions: MockWorkflowExecutionCursorOptions = {}
): jest.Mocked<WorkflowExecutionLoopParams> =>
  ({
    workflowRuntime: {
      getWorkflowExecution: jest.fn().mockReturnValue({
        id: 'exec-parent',
        spaceId: 'default',
        startedAt: '2025-06-01T12:00:00.000Z',
        scopeStack: [],
      }),
      getCurrentNode: jest.fn().mockReturnValue(undefined),
    },
    workflowExecutionCursor: createMockWorkflowExecutionCursor(cursorOptions),
    workflowExecutionState: {
      updateWorkflowExecution: jest.fn(),
      getLatestStepExecution: jest.fn().mockReturnValue(undefined),
      getStepExecutionsByStepId: jest.fn().mockReturnValue([]),
    },
    workflowExecutionRepository: {
      getWorkflowExecutionById: jest.fn().mockResolvedValue(undefined),
    },
    workflowTaskManager: {
      scheduleResumeTask: jest.fn().mockResolvedValue({ taskId: 'resume-task-1' }),
      scheduleWorkflowGlobalTimeoutResumeTask: jest
        .fn()
        .mockResolvedValue({ taskId: 'wf-global-timeout-1' }),
      ensureWakeTask: jest.fn().mockResolvedValue(undefined),
      runExistingResumeTask: jest.fn().mockResolvedValue(undefined),
    },
    fakeRequest: {},
    workflowExecutionGraph: {
      getWorkflowLevelTimeout: jest.fn().mockReturnValue(undefined),
      getNode: jest.fn().mockReturnValue(undefined),
    },
    workflowLogger: {
      logWarn: jest.fn(),
    },
    stepIoService: {},
  }) as unknown as jest.Mocked<WorkflowExecutionLoopParams>;

const makeStepRuntime = (
  overrides: Partial<StepExecutionRuntime> = {}
): jest.Mocked<StepExecutionRuntime> =>
  ({
    stepExecution: undefined,
    abortController: new AbortController(),
    node: { stepType: 'wait' },
    ...overrides,
  }) as unknown as jest.Mocked<StepExecutionRuntime>;

describe('handleExecutionDelay', () => {
  describe('WAITING_FOR_INPUT step (HITL)', () => {
    it('should set workflow status to WAITING_FOR_INPUT', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({
        stepExecution: { status: ExecutionStatus.WAITING_FOR_INPUT } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.WAITING_FOR_INPUT,
      });
    });

    it('should not schedule workflow timeout resume when the graph has no workflow-level timeout', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({
        stepExecution: { status: ExecutionStatus.WAITING_FOR_INPUT } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(
        params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
      ).not.toHaveBeenCalled();
      expect(params.workflowTaskManager.ensureWakeTask).not.toHaveBeenCalled();
    });

    it.each(['owner', 'initiator'] as const)(
      'retains the %s credential without a timeout or fails the wait',
      async (mode) => {
        const params = makeParams();
        const execution = params.workflowRuntime.getWorkflowExecution();
        jest.mocked(params.workflowRuntime.getWorkflowExecution).mockReturnValue({
          ...execution,
          effectiveIdentity: { type: 'user', mode, username: 'alice', realm: 'native' },
        });
        const stepRuntime = makeStepRuntime({
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_INPUT,
          } as StepExecutionRuntime['stepExecution'],
        });
        await handleExecutionDelay(params, stepRuntime);
        expect(params.workflowTaskManager.ensureWakeTask).toHaveBeenCalledWith({
          executionId: execution.id,
          spaceId: execution.spaceId,
          fakeRequest: params.fakeRequest,
          runAt: expect.any(Date),
        });
        jest
          .mocked(params.workflowTaskManager.ensureWakeTask)
          .mockRejectedValueOnce(new Error('cannot retain key'));
        await expect(handleExecutionDelay(params, stepRuntime)).rejects.toBeInstanceOf(
          ResumeTaskSchedulingError
        );
      }
    );

    it('keeps the armed user wake when only the extra timer conflicts', async () => {
      const params = makeParams();
      jest.mocked(params.workflowRuntime.getWorkflowExecution).mockReturnValue({
        ...params.workflowRuntime.getWorkflowExecution(),
        effectiveIdentity: { type: 'user', mode: 'owner', username: 'alice', realm: 'native' },
      });
      jest.mocked(params.workflowExecutionGraph.getWorkflowLevelTimeout).mockReturnValue('2h');
      jest
        .mocked(params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask)
        .mockRejectedValue(new Error('409'));
      await handleExecutionDelay(
        params,
        makeStepRuntime({
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_INPUT,
          } as StepExecutionRuntime['stepExecution'],
        })
      );
      expect(params.workflowLogger.logWarn).toHaveBeenCalledWith(expect.stringContaining('409'));
      expect(params.workflowTaskManager.ensureWakeTask).not.toHaveBeenCalled();
    });

    it('should schedule approval deadline for waitForApproval without workflow-level timeout', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
        const params = makeParams();
        const stepRuntime = makeStepRuntime({
          node: {
            type: 'waitForApproval',
            stepType: 'waitForApproval',
            configuration: { timeout: '30s' },
          } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_INPUT,
            startedAt: '2025-06-01T12:00:00.000Z',
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
        ).toHaveBeenCalledTimes(1);
        const call = (
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
        ).mock.calls[0][0];
        expect(call.resumeAt.toISOString()).toBe('2025-06-01T12:00:30.000Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it('should schedule input deadline for waitForInput without workflow-level timeout', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
        const params = makeParams();
        const stepRuntime = makeStepRuntime({
          node: {
            type: 'waitForInput',
            stepType: 'waitForInput',
            configuration: { timeout: '30s' },
          } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_INPUT,
            startedAt: '2025-06-01T12:00:00.000Z',
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
        ).toHaveBeenCalledTimes(1);
        const call = (
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
        ).mock.calls[0][0];
        expect(call.resumeAt.toISOString()).toBe('2025-06-01T12:00:30.000Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it('should schedule workflow timeout resume at startedAt + timeout when workflow-level timeout exists', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');

        const stepRuntime = makeStepRuntime({
          stepExecution: { status: ExecutionStatus.WAITING_FOR_INPUT } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
        ).toHaveBeenCalledTimes(1);
        const call = (
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
        ).mock.calls[0][0];
        expect(call.workflowExecution).toEqual(
          expect.objectContaining({
            id: 'exec-parent',
            startedAt: '2025-06-01T12:00:00.000Z',
          })
        );
        expect(call.resumeAt.toISOString()).toBe('2025-06-01T14:00:00.000Z');
      } finally {
        jest.useRealTimers();
      }
    });

    it.each([
      {
        label: 'step deadline before workflow global',
        nowIso: '2025-06-01T12:00:15.000Z',
        workflowLevelTimeout: '10m',
      },
      {
        label: 'step deadline with no workflow-level timeout',
        nowIso: '2025-06-01T12:00:10.000Z',
        workflowLevelTimeout: undefined as string | undefined,
      },
    ])(
      'should schedule idle resume from enclosing step timeout ($label)',
      async ({ nowIso, workflowLevelTimeout }) => {
        jest.useFakeTimers();
        try {
          jest.setSystemTime(new Date(nowIso));
          const params = makeParams({
            currentStackFrames: [
              {
                stepId: 'timedParent',
                nestedScopes: [
                  {
                    nodeId: 'enterTimeoutZone_timedParent',
                    nodeType: 'enter-timeout-zone',
                  },
                ],
              },
            ],
          });
          (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue(
            workflowLevelTimeout
          );
          (params.workflowExecutionGraph.getNode as jest.Mock).mockImplementation(
            (nodeId: string) => {
              if (nodeId === 'enterTimeoutZone_timedParent') {
                return {
                  id: 'enterTimeoutZone_timedParent',
                  type: 'enter-timeout-zone',
                  stepId: 'timedParent',
                  stepType: 'step_level_timeout',
                  timeout: '30s',
                };
              }
              return undefined;
            }
          );
          (params.workflowExecutionState.getStepExecutionsByStepId as jest.Mock).mockImplementation(
            (stepId: string) =>
              stepId === 'timedParent'
                ? [
                    { stepType: 'step_level_timeout', startedAt: '2025-06-01T12:00:00.000Z' },
                    { stepType: 'foreach', startedAt: '2025-06-01T12:00:05.000Z' },
                  ]
                : []
          );

          const stepRuntime = makeStepRuntime({
            stepExecution: { status: ExecutionStatus.WAITING_FOR_INPUT } as any,
          });

          await handleExecutionDelay(params, stepRuntime);

          expect(
            params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
          ).toHaveBeenCalledTimes(1);
          const call = (
            params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
          ).mock.calls[0][0];
          expect(call.resumeAt.toISOString()).toBe('2025-06-01T12:00:30.000Z');
        } finally {
          jest.useRealTimers();
        }
      }
    );
    it('should schedule idle resume from the rendered step timeout frozen on zone state', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:10.000Z'));
        const params = makeParams({
          currentStackFrames: [
            {
              stepId: 'timedParent',
              nestedScopes: [
                { nodeId: 'enterTimeoutZone_timedParent', nodeType: 'enter-timeout-zone' },
              ],
            },
          ],
        });
        (params.workflowExecutionGraph.getNode as jest.Mock).mockImplementation((nodeId: string) =>
          nodeId === 'enterTimeoutZone_timedParent'
            ? {
                id: 'enterTimeoutZone_timedParent',
                type: 'enter-timeout-zone',
                stepId: 'timedParent',
                stepType: 'step_level_timeout',
                timeout: '{{ inputs.stepTimeout }}',
              }
            : undefined
        );
        (params.workflowExecutionState.getStepExecutionsByStepId as jest.Mock).mockImplementation(
          (stepId: string) =>
            stepId === 'timedParent'
              ? [
                  {
                    stepType: 'step_level_timeout',
                    startedAt: '2025-06-01T12:00:00.000Z',
                    state: { resolvedTimeout: '45s' },
                  },
                  { stepType: 'foreach', startedAt: '2025-06-01T12:00:05.000Z', state: {} },
                ]
              : []
        );

        const stepRuntime = makeStepRuntime({
          stepExecution: { status: ExecutionStatus.WAITING_FOR_INPUT } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        const call = (
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
        ).mock.calls[0][0];
        expect(call.resumeAt.toISOString()).toBe('2025-06-01T12:00:45.000Z');
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('WAITING_FOR_CHILD step (sync child workflow)', () => {
    it('should set workflow status to WAITING_FOR_CHILD', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({
        node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
        stepExecution: { status: ExecutionStatus.WAITING_FOR_CHILD } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.WAITING_FOR_CHILD,
      });
      expect(
        params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
      ).not.toHaveBeenCalled();
    });

    // Step tests compile the full definition (including the default workflow timeout) and then
    // narrow the graph to the selected step, which drops the timeout zone. Child completion
    // wakes an existing parent task and must not fall back to the child's request.
    it('arms the parent wake task from the parent request when the step graph has no timeout', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
        const params = makeParams();
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.RUNNING,
        });

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
        ).not.toHaveBeenCalled();
        expect(params.workflowTaskManager.ensureWakeTask).toHaveBeenCalledTimes(1);
        expect(params.workflowTaskManager.ensureWakeTask).toHaveBeenCalledWith({
          executionId: 'exec-parent',
          spaceId: 'default',
          fakeRequest: params.fakeRequest,
          runAt: new Date('2025-06-01T18:00:00.000Z'),
        });
        expect(params.workflowTaskManager.runExistingResumeTask).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('arms the parent wake task before waking when the child already finished and the graph has no timeout', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
        const params = makeParams();
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.COMPLETED,
        });

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(params.workflowTaskManager.ensureWakeTask).toHaveBeenCalledWith(
          expect.objectContaining({
            executionId: 'exec-parent',
            fakeRequest: params.fakeRequest,
          })
        );
        expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith(
          'exec-parent'
        );
        expect(
          (params.workflowTaskManager.ensureWakeTask as jest.Mock).mock.invocationCallOrder[0]
        ).toBeLessThan(
          (params.workflowTaskManager.runExistingResumeTask as jest.Mock).mock
            .invocationCallOrder[0]
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('still handshakes when arming the parent wake task fails and the graph has no timeout', async () => {
      const params = makeParams();
      (params.workflowTaskManager.ensureWakeTask as jest.Mock).mockRejectedValue(
        new Error('arm failed')
      );
      (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
      });

      const stepRuntime = makeStepRuntime({
        node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING_FOR_CHILD,
          state: { executionId: 'child-exec-1' },
        } as any,
      });

      await expect(handleExecutionDelay(params, stepRuntime)).resolves.toBeUndefined();
      expect(params.workflowLogger.logWarn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to arm sync parent wake task')
      );
      expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith('exec-parent');
    });

    it('should schedule workflow timeout resume when WAITING_FOR_CHILD and workflow-level timeout exists', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: { status: ExecutionStatus.WAITING_FOR_CHILD } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(
          params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
        ).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    // When the workflow timeout zone is still on the graph, that deadline is what arms the
    // parent's wake task. Step-graph extraction can drop the zone; that case is covered above.
    it('should arm the parent wake task from the default workflow timeout alone', async () => {
      const params = makeParams();
      (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue(
        DEFAULT_WORKFLOW_TIMEOUT
      );
      (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.RUNNING,
      });

      const stepRuntime = makeStepRuntime({
        node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING_FOR_CHILD,
          state: { executionId: 'child-exec-1' },
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(
        params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
      ).toHaveBeenCalledTimes(1);
      expect(params.workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
        'child-exec-1',
        'default'
      );
    });

    it('should immediately wake the parent when the sync child is already terminal', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.COMPLETED,
        });

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(params.workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
          'child-exec-1',
          'default'
        );
        expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith(
          'exec-parent'
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('should wake the parent in the default space when the execution has no spaceId', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
          id: 'exec-parent',
          spaceId: undefined,
          startedAt: '2025-06-01T12:00:00.000Z',
          scopeStack: [],
        });
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.COMPLETED,
        });

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(params.workflowExecutionRepository.getWorkflowExecutionById).toHaveBeenCalledWith(
          'child-exec-1',
          'default'
        );
        expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith(
          'exec-parent'
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('should not wake the parent when the sync child is still running', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.RUNNING,
        });

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(params.workflowTaskManager.runExistingResumeTask).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('should not fail the wait when the handshake cannot wake the parent', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T13:00:00.000Z'));
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');
        (
          params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock
        ).mockResolvedValue({
          id: 'child-exec-1',
          status: ExecutionStatus.COMPLETED,
        });
        (params.workflowTaskManager.runExistingResumeTask as jest.Mock).mockRejectedValue(
          new Error('not found')
        );

        const stepRuntime = makeStepRuntime({
          node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING_FOR_CHILD,
            state: { executionId: 'child-exec-1' },
          } as any,
        });

        await expect(handleExecutionDelay(params, stepRuntime)).resolves.toBeUndefined();
        expect(params.workflowLogger.logWarn).toHaveBeenCalledWith(
          expect.stringContaining('Failed to wake parent after detecting terminal sync child')
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('should still handshake when timeout scheduling fails', async () => {
      const params = makeParams();
      (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('2h');
      (
        params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
      ).mockRejectedValue(new Error('timer schedule failed'));
      (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
      });

      const stepRuntime = makeStepRuntime({
        node: { stepType: WORKFLOW_EXECUTE_STEP_TYPE } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING_FOR_CHILD,
          state: { executionId: 'child-exec-1' },
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith('exec-parent');
    });
  });

  describe('non-waiting step (no-op)', () => {
    it('should not update workflow status when step has no execution', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({ stepExecution: undefined });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('should not update workflow status when step is RUNNING', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({
        stepExecution: { status: ExecutionStatus.RUNNING } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('missing resumeAt', () => {
    it('returns early without scheduling when resumeAt is not a string', async () => {
      const params = makeParams();
      const stepRuntime = makeStepRuntime({
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: {},
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.scheduleResumeTask).not.toHaveBeenCalled();
      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('short wait (< 5s) in-process', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('sleeps in-process without changing workflow status or parking on TM', async () => {
      const params = makeParams();
      const resumeAt = new Date(Date.now() + 100).toISOString();
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      const delayPromise = handleExecutionDelay(params, stepRuntime);
      await jest.advanceTimersByTimeAsync(100);
      await delayPromise;

      expect(params.workflowTaskManager.scheduleResumeTask).not.toHaveBeenCalled();
      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
      expect(params.workflowExecutionCursor.stop).not.toHaveBeenCalled();
    });

    it('workflow.executeAsync uses short in-process path like other steps', async () => {
      const params = makeParams();
      const resumeAt = new Date(Date.now() + 100).toISOString();
      const stepRuntime = makeStepRuntime({
        node: { stepType: WORKFLOW_EXECUTE_ASYNC_STEP_TYPE } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      const delayPromise = handleExecutionDelay(params, stepRuntime);
      await jest.advanceTimersByTimeAsync(100);
      await delayPromise;

      expect(params.workflowTaskManager.scheduleResumeTask).not.toHaveBeenCalled();
      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
      expect(params.workflowExecutionCursor.stop).not.toHaveBeenCalled();
    });
  });

  describe('short wait — abort during in-process sleep (real timers)', () => {
    it('on step abort during sleep does not change workflow status (cancel / interrupt path)', async () => {
      const params = makeParams();
      const resumeAt = new Date(Date.now() + 3000).toISOString();
      const ac = new AbortController();
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        abortController: ac,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      queueMicrotask(() => ac.abort());

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.scheduleResumeTask).not.toHaveBeenCalled();
      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
      expect(params.workflowExecutionCursor.stop).not.toHaveBeenCalled();
    });
  });

  describe('long wait (>= 5s) schedules TM resume task', () => {
    it('schedules resume task and sets workflow status to WAITING', async () => {
      const params = makeParams();
      const resumeAtDate = new Date(Date.now() + 8000);
      const resumeAt = resumeAtDate.toISOString();
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.scheduleResumeTask).toHaveBeenCalledTimes(1);
      const call = (params.workflowTaskManager.scheduleResumeTask as jest.Mock).mock.calls[0][0];
      expect(call.workflowExecution).toEqual(expect.objectContaining({ id: 'exec-parent' }));
      expect(call.resumeAt.getTime()).toBe(resumeAtDate.getTime());
      expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.WAITING,
      });
      expect(params.workflowExecutionCursor.stop).toHaveBeenCalledTimes(1);
    });

    it('schedules the resume at the workflow deadline when it is sooner than the wait', async () => {
      jest.useFakeTimers();
      try {
        const startedAt = '2025-06-01T12:00:00.000Z';
        jest.setSystemTime(new Date(startedAt));
        const params = makeParams();
        (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
          id: 'exec-parent',
          spaceId: 'default',
          startedAt,
          scopeStack: [],
        });
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('20s');
        const waitEndsAt = new Date(Date.now() + 60_000).toISOString();
        const stepRuntime = makeStepRuntime({
          node: { stepType: 'wait' } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING,
            state: { resumeAt: waitEndsAt },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        const call = (params.workflowTaskManager.scheduleResumeTask as jest.Mock).mock.calls[0][0];
        expect(call.resumeAt).toEqual(new Date(Date.parse(startedAt) + 20_000));
        expect(stepRuntime.stepExecution?.state?.resumeAt).toBe(waitEndsAt);
      } finally {
        jest.useRealTimers();
      }
    });

    it('schedules the resume at an enclosing step timeout when it is sooner than the wait', async () => {
      jest.useFakeTimers();
      try {
        const startedAt = '2025-06-01T12:00:00.000Z';
        jest.setSystemTime(new Date(startedAt));
        const params = makeParams({
          currentStackFrames: [
            {
              stepId: 'pause',
              nestedScopes: [
                {
                  nodeId: 'enterTimeout_pause',
                  nodeType: 'enter-timeout-zone',
                },
              ],
            },
          ],
        });
        (params.workflowExecutionGraph.getNode as jest.Mock).mockReturnValue({
          type: 'enter-timeout-zone',
          stepType: 'step_level_timeout',
          stepId: 'pause',
          timeout: '15s',
        });
        (params.workflowExecutionState.getStepExecutionsByStepId as jest.Mock).mockReturnValue([
          {
            stepType: 'step_level_timeout',
            startedAt,
          },
        ]);
        const waitEndsAt = new Date(Date.now() + 60_000).toISOString();
        const stepRuntime = makeStepRuntime({
          node: { stepType: 'wait' } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING,
            state: { resumeAt: waitEndsAt },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        const call = (params.workflowTaskManager.scheduleResumeTask as jest.Mock).mock.calls[0][0];
        expect(call.resumeAt).toEqual(new Date(Date.parse(startedAt) + 15_000));
        expect(stepRuntime.stepExecution?.state?.resumeAt).toBe(waitEndsAt);
      } finally {
        jest.useRealTimers();
      }
    });

    it('schedules a claimable wake when the enclosing deadline is already due', async () => {
      jest.useFakeTimers();
      try {
        const now = new Date('2026-10-28T12:00:00.000Z');
        jest.setSystemTime(now);
        const params = makeParams();
        (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('20s');
        const waitEndsAt = new Date(now.getTime() + 60_000).toISOString();
        const stepRuntime = makeStepRuntime({
          node: { stepType: 'wait' } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING,
            state: { resumeAt: waitEndsAt },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        const call = (params.workflowTaskManager.scheduleResumeTask as jest.Mock).mock.calls[0][0];
        expect(call.resumeAt).toEqual(new Date(now.getTime() + 500));
        expect(stepRuntime.stepExecution?.state?.resumeAt).toBe(waitEndsAt);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('resumeAt in the past', () => {
    it('uses 0ms in-process sleep (no negative timeout)', async () => {
      const params = makeParams();
      const resumeAt = new Date(Date.now() - 5000).toISOString();
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.scheduleResumeTask).not.toHaveBeenCalled();
      expect(params.workflowExecutionState.updateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('exact 5s boundary', () => {
    it('diff exactly at SHORT_DURATION_THRESHOLD goes to TM path', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2025-06-01T12:00:00.000Z'));
        const params = makeParams();
        const resumeAt = new Date(Date.now() + 5000).toISOString();
        const stepRuntime = makeStepRuntime({
          node: { stepType: 'wait' } as any,
          stepExecution: {
            status: ExecutionStatus.WAITING,
            state: { resumeAt },
          } as any,
        });

        await handleExecutionDelay(params, stepRuntime);

        expect(params.workflowTaskManager.scheduleResumeTask).toHaveBeenCalledTimes(1);
        expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
          status: ExecutionStatus.WAITING,
        });
        expect(params.workflowExecutionCursor.stop).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('forceTaskSchedule parks on TM even for short remaining delay', () => {
    it('schedules resume and sets WAITING when forceTaskSchedule is set', async () => {
      const params = makeParams();
      const resumeAtDate = new Date(Date.now() + 500);
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt: resumeAtDate.toISOString(), forceTaskSchedule: true },
        } as any,
      });

      await handleExecutionDelay(params, stepRuntime);

      expect(params.workflowTaskManager.scheduleResumeTask).toHaveBeenCalledTimes(1);
      expect(params.workflowExecutionState.updateWorkflowExecution).toHaveBeenCalledWith({
        status: ExecutionStatus.WAITING,
      });
      expect(params.workflowExecutionCursor.stop).toHaveBeenCalledTimes(1);
    });
  });

  describe('TM scheduling errors', () => {
    it('propagates scheduleResumeTask failure as a ResumeTaskSchedulingError', async () => {
      const params = makeParams();
      const schedulingError = new Error('task manager unavailable');
      (params.workflowTaskManager.scheduleResumeTask as jest.Mock).mockRejectedValue(
        schedulingError
      );
      const resumeAt = new Date(Date.now() + 8000).toISOString();
      const stepRuntime = makeStepRuntime({
        node: { stepType: 'wait' } as any,
        stepExecution: {
          status: ExecutionStatus.WAITING,
          state: { resumeAt },
        } as any,
      });

      const error = await handleExecutionDelay(params, stepRuntime).catch((e) => e);

      expect(error).toBeInstanceOf(ResumeTaskSchedulingError);
      expect(error.message).toBe(
        'Failed to schedule workflow resume task: task manager unavailable'
      );
      expect(error.cause).toBe(schedulingError);
    });
  });
});

describe('getWorkflowIdleTimeoutResumeAtAfterLoop', () => {
  it('returns a future runAt when execution is still waiting for input', () => {
    const params = makeParams();
    (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
      id: 'exec-parent',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      startedAt: '2025-06-01T12:00:00.000Z',
      scopeStack: [],
    });
    (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
      stepId: 'app',
      type: 'waitForApproval',
      configuration: { timeout: '24h' },
    });
    (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
      startedAt: '2025-06-01T12:00:00.000Z',
    });

    const resumeAt = getWorkflowIdleTimeoutResumeAtAfterLoop(params);

    expect(resumeAt).toBeInstanceOf(Date);
    expect(resumeAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('does not parse a templated YAML timeout when the rendered duration is persisted', () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
      const params = makeParams();
      (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
        id: 'exec-parent',
        status: ExecutionStatus.WAITING_FOR_INPUT,
        startedAt: '2025-06-01T12:00:00.000Z',
        scopeStack: [],
      });
      (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
        stepId: 'app',
        type: 'waitForApproval',
        configuration: { timeout: "{{ inputs.expiresIn | default: '72h' }}" },
      });
      (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
        startedAt: '2025-06-01T12:00:00.000Z',
        state: { dynamicTimeout: '30s' },
      });

      expect(getWorkflowIdleTimeoutResumeAtAfterLoop(params)?.getTime()).toBe(
        Date.parse('2025-06-01T12:00:30.000Z')
      );
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ensureWorkflowIdleTimeoutResumeAfterLoop', () => {
  it('schedules the global-timeout resume task when execution is still waiting for input', async () => {
    const params = makeParams();
    (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
      id: 'exec-parent',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      startedAt: '2025-06-01T12:00:00.000Z',
      scopeStack: [],
    });
    (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
      stepId: 'app',
      type: 'waitForApproval',
      configuration: { timeout: '24h' },
    });
    (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
      startedAt: '2025-06-01T12:00:00.000Z',
    });

    await ensureWorkflowIdleTimeoutResumeAfterLoop(params);

    expect(
      params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
    ).toHaveBeenCalledTimes(1);
  });

  it('does nothing when execution is not waiting', async () => {
    const params = makeParams();
    (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
      id: 'exec-parent',
      status: ExecutionStatus.RUNNING,
      startedAt: '2025-06-01T12:00:00.000Z',
      scopeStack: [],
    });

    await ensureWorkflowIdleTimeoutResumeAfterLoop(params);

    expect(
      params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
    ).not.toHaveBeenCalled();
  });

  it('wakes the parent when re-arming WAITING_FOR_CHILD and the child is already terminal', async () => {
    const params = makeParams();
    (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
      id: 'exec-parent',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_CHILD,
      startedAt: '2025-06-01T12:00:00.000Z',
      scopeStack: [],
    });
    (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
      stepId: 'run_child',
      type: WORKFLOW_EXECUTE_STEP_TYPE,
      stepType: WORKFLOW_EXECUTE_STEP_TYPE,
    });
    (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('6h');
    (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
      startedAt: '2025-06-01T12:00:00.000Z',
      state: { executionId: 'child-exec-1' },
    });
    (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
      id: 'child-exec-1',
      status: ExecutionStatus.COMPLETED,
    });

    await ensureWorkflowIdleTimeoutResumeAfterLoop(params);

    expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith('exec-parent');
  });

  it('still handshakes when re-arm scheduling fails', async () => {
    const params = makeParams();
    (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
      id: 'exec-parent',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_CHILD,
      startedAt: '2025-06-01T12:00:00.000Z',
      scopeStack: [],
    });
    (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
      stepId: 'run_child',
      type: WORKFLOW_EXECUTE_STEP_TYPE,
      stepType: WORKFLOW_EXECUTE_STEP_TYPE,
    });
    (params.workflowExecutionGraph.getWorkflowLevelTimeout as jest.Mock).mockReturnValue('6h');
    (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
      startedAt: '2025-06-01T12:00:00.000Z',
      state: { executionId: 'child-exec-1' },
    });
    (
      params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask as jest.Mock
    ).mockRejectedValue(new Error('timer schedule failed'));
    (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
      id: 'child-exec-1',
      status: ExecutionStatus.COMPLETED,
    });

    await ensureWorkflowIdleTimeoutResumeAfterLoop(params);

    expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith('exec-parent');
  });

  it('arms the parent wake task when re-entering WAITING_FOR_CHILD without a graph timeout', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2025-06-01T12:00:15.000Z'));
      const params = makeParams();
      (params.workflowRuntime.getWorkflowExecution as jest.Mock).mockReturnValue({
        id: 'exec-parent',
        spaceId: 'default',
        status: ExecutionStatus.WAITING_FOR_CHILD,
        startedAt: '2025-06-01T12:00:00.000Z',
        scopeStack: [],
      });
      (params.workflowRuntime.getCurrentNode as jest.Mock).mockReturnValue({
        stepId: 'child',
        type: WORKFLOW_EXECUTE_STEP_TYPE,
        stepType: WORKFLOW_EXECUTE_STEP_TYPE,
      });
      (params.workflowExecutionState.getLatestStepExecution as jest.Mock).mockReturnValue({
        startedAt: '2025-06-01T12:00:00.000Z',
        state: { executionId: 'child-exec-1' },
      });
      (params.workflowExecutionRepository.getWorkflowExecutionById as jest.Mock).mockResolvedValue({
        id: 'child-exec-1',
        status: ExecutionStatus.COMPLETED,
      });

      await ensureWorkflowIdleTimeoutResumeAfterLoop(params);

      expect(
        params.workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask
      ).not.toHaveBeenCalled();
      expect(params.workflowTaskManager.ensureWakeTask).toHaveBeenCalledWith({
        executionId: 'exec-parent',
        spaceId: 'default',
        fakeRequest: params.fakeRequest,
        runAt: new Date('2025-06-01T18:00:00.000Z'),
      });
      expect(params.workflowTaskManager.runExistingResumeTask).toHaveBeenCalledWith('exec-parent');
    } finally {
      jest.useRealTimers();
    }
  });
});
