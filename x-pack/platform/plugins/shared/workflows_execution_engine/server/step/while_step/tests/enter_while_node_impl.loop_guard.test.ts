/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflowExecution, WhileStep } from '@kbn/workflows';
import type { EnterWhileNode } from '@kbn/workflows/graph';
import { createLoopBoundaryGuard } from '../../../execution_guards/loop_boundary_guard';
import type { GuardResult, LoopIterationContext } from '../../../execution_guards/types';
import type { StepExecutionRuntime } from '../../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../../workflow_event_logger';
import { EnterWhileNodeImpl } from '../enter_while_node_impl';
import type { WhileStepState } from '../types';

describe('EnterWhileNodeImpl loop-boundary guard', () => {
  let state: WhileStepState | undefined;
  let execution: EsWorkflowExecution;
  let workflowExecutionRuntimeManager: jest.Mocked<
    Pick<
      WorkflowExecutionRuntimeManager,
      'navigateToNextNode' | 'enterScope' | 'cancelBySystem' | 'getWorkflowExecution'
    >
  >;
  let stepExecutionRuntime: StepExecutionRuntime;
  let workflowLogger: IWorkflowEventLogger;
  let onLoopIteration: jest.Mock<Promise<GuardResult>, [LoopIterationContext]>;
  let underTest: EnterWhileNodeImpl;

  const iterationBodiesRun = () => workflowExecutionRuntimeManager.enterScope.mock.calls.length;

  beforeEach(() => {
    state = undefined;
    execution = {
      id: 'exec-1',
      workflowId: 'wf-1',
      spaceId: 'default',
      triggeredBy: 'alert',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    } as EsWorkflowExecution;
    const node = {
      id: 'loop',
      type: 'enter-while',
      stepId: 'loop',
      stepType: 'while',
      exitNodeId: 'exit',
      configuration: { condition: 'true' } as WhileStep,
    } as EnterWhileNode;
    workflowExecutionRuntimeManager = {
      navigateToNextNode: jest.fn(),
      enterScope: jest.fn(),
      cancelBySystem: jest.fn().mockResolvedValue(undefined),
      getWorkflowExecution: jest.fn(() => execution),
    };
    stepExecutionRuntime = {
      startStep: jest.fn(),
      setInput: jest.fn(),
      getCurrentStepState: jest.fn(() => state),
      setCurrentStepState: jest.fn((next) => {
        state = next;
      }),
    } as unknown as StepExecutionRuntime;
    workflowLogger = { logDebug: jest.fn(), logInfo: jest.fn() } as unknown as IWorkflowEventLogger;
    onLoopIteration = jest.fn();
    underTest = new EnterWhileNodeImpl(
      node,
      workflowExecutionRuntimeManager as unknown as WorkflowExecutionRuntimeManager,
      stepExecutionRuntime,
      workflowLogger,
      createLoopBoundaryGuard({
        getGuards: () => [{ id: 'g', onLoopIteration }],
        logger: loggerMock.create(),
      })
    );
  });

  /** Runs the node the way the engine does: ExitWhile navigates back to it while the condition holds. */
  const runUntilStopped = async (maxRuns: number) => {
    for (let i = 0; i < maxRuns; i++) {
      await underTest.run();
      if (workflowExecutionRuntimeManager.cancelBySystem.mock.calls.length > 0) return;
    }
  };

  it('R4.AC2: runs exactly 2 iteration bodies when the guard stops at boundary 2', async () => {
    onLoopIteration.mockImplementation(async ({ iteration }) =>
      iteration === 2 ? { allow: false, reason: 'Usage limit reached' } : { allow: true }
    );

    await runUntilStopped(10);

    expect(iterationBodiesRun()).toBe(2);
    expect(onLoopIteration.mock.calls.map(([ctx]) => ctx.iteration)).toEqual([1, 2]);
    expect(workflowExecutionRuntimeManager.cancelBySystem).toHaveBeenCalledWith(
      'Usage limit reached',
      stepExecutionRuntime
    );
  });

  it('does not call the guard before the first iteration', async () => {
    onLoopIteration.mockResolvedValue({ allow: true });

    await underTest.run();

    expect(onLoopIteration).not.toHaveBeenCalled();
    expect(iterationBodiesRun()).toBe(1);
  });

  it('hands the guard the execution id, the loop step and the accumulated usage', async () => {
    onLoopIteration.mockResolvedValue({ allow: true });

    await underTest.run();
    await underTest.run();

    expect(onLoopIteration).toHaveBeenCalledWith({
      workflowId: 'wf-1',
      spaceId: 'default',
      triggeredBy: 'alert',
      executionId: 'exec-1',
      stepId: 'loop',
      loopType: 'while',
      iteration: 1,
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    });
  });

  it('continues the loop when the guard rejects (fail open)', async () => {
    onLoopIteration.mockRejectedValue(new Error('spend read failed'));

    await runUntilStopped(4);

    expect(iterationBodiesRun()).toBe(4);
    expect(workflowExecutionRuntimeManager.cancelBySystem).not.toHaveBeenCalled();
  });

  it('never calls the guard for a test run', async () => {
    execution.isTestRun = true;
    onLoopIteration.mockResolvedValue({ allow: false, reason: 'Usage limit reached' });

    await runUntilStopped(4);

    expect(onLoopIteration).not.toHaveBeenCalled();
    expect(iterationBodiesRun()).toBe(4);
  });
});
