/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { EsWorkflowExecution, ForEachStep } from '@kbn/workflows';
import type { EnterForeachNode } from '@kbn/workflows/graph';
import { createLoopBoundaryGuard } from '../../../execution_guards/loop_boundary_guard';
import type {
  ExecutionGuard,
  GuardResult,
  LoopIterationContext,
} from '../../../execution_guards/types';
import type { StepExecutionRuntime } from '../../../workflow_context_manager/step_execution_runtime';
import type { WorkflowExecutionRuntimeManager } from '../../../workflow_context_manager/workflow_execution_runtime_manager';
import type { IWorkflowEventLogger } from '../../../workflow_event_logger';
import { EnterForeachNodeImpl } from '../enter_foreach_node_impl';

const ITEM_COUNT = 10;

describe('EnterForeachNodeImpl loop-boundary guard', () => {
  const usage = { inputTokens: 100, outputTokens: 50, totalTokens: 150 };
  let node: EnterForeachNode;
  let state: { index: number; total: number } | undefined;
  let execution: EsWorkflowExecution;
  let workflowExecutionRuntimeManager: jest.Mocked<
    Pick<
      WorkflowExecutionRuntimeManager,
      | 'navigateToNextNode'
      | 'navigateToNode'
      | 'navigateToSynthetic'
      | 'cancelBySystem'
      | 'getWorkflowExecution'
    >
  >;
  let stepExecutionRuntime: StepExecutionRuntime;
  let workflowLogger: IWorkflowEventLogger;
  let onLoopIteration: jest.Mock<Promise<GuardResult>, [LoopIterationContext]>;

  const createUnderTest = (guards: ExecutionGuard[]) =>
    new EnterForeachNodeImpl(
      node,
      workflowExecutionRuntimeManager as unknown as WorkflowExecutionRuntimeManager,
      stepExecutionRuntime,
      workflowLogger,
      createLoopBoundaryGuard({ getGuards: () => guards, logger: loggerMock.create() })
    );

  /** Runs the node the way the engine does: once to enter, then once per iteration boundary. */
  const runUntilStopped = async (underTest: EnterForeachNodeImpl) => {
    for (let i = 0; i <= ITEM_COUNT + 1; i++) {
      await underTest.run();
      if (workflowExecutionRuntimeManager.cancelBySystem.mock.calls.length > 0) return;
      if (workflowExecutionRuntimeManager.navigateToNode.mock.calls.length > 0) return;
    }
  };

  const iterationBodiesRun = () =>
    workflowExecutionRuntimeManager.navigateToSynthetic.mock.calls.length;

  beforeEach(() => {
    state = undefined;
    execution = {
      id: 'exec-1',
      workflowId: 'wf-1',
      spaceId: 'default',
      triggeredBy: 'scheduled',
      usage,
    } as EsWorkflowExecution;
    node = {
      id: 'loop',
      type: 'enter-foreach',
      stepId: 'loop',
      stepType: 'foreach',
      exitNodeId: 'exit',
      configuration: {
        foreach: JSON.stringify(Array.from({ length: ITEM_COUNT }, (_, i) => `item-${i}`)),
      } as ForEachStep,
    };
    workflowExecutionRuntimeManager = {
      navigateToNextNode: jest.fn(),
      navigateToNode: jest.fn(),
      navigateToSynthetic: jest.fn(),
      cancelBySystem: jest.fn().mockResolvedValue(undefined),
      getWorkflowExecution: jest.fn(() => execution),
    };
    stepExecutionRuntime = {
      startStep: jest.fn(),
      finishStep: jest.fn(),
      getCurrentStepState: jest.fn(() => state),
      setCurrentStepState: jest.fn((next) => {
        state = next;
      }),
      setInput: jest.fn(),
      contextManager: {
        renderValueAccordingToContext: jest.fn((input) => input),
        evaluateExpressionInContext: jest.fn((input) => input),
      },
    } as unknown as StepExecutionRuntime;
    workflowLogger = { logDebug: jest.fn(), logInfo: jest.fn() } as unknown as IWorkflowEventLogger;
    onLoopIteration = jest.fn();
  });

  it('runs exactly 3 iteration bodies when the guard stops at boundary 3 of 10', async () => {
    onLoopIteration.mockImplementation(async ({ iteration }) =>
      iteration === 3 ? { allow: false, reason: 'Usage limit reached' } : { allow: true }
    );

    await runUntilStopped(createUnderTest([{ id: 'g', onLoopIteration }]));

    expect(iterationBodiesRun()).toBe(3);
    expect(onLoopIteration.mock.calls.map(([ctx]) => ctx.iteration)).toEqual([1, 2, 3]);
    expect(workflowExecutionRuntimeManager.cancelBySystem).toHaveBeenCalledTimes(1);
    expect(workflowExecutionRuntimeManager.cancelBySystem).toHaveBeenCalledWith(
      'Usage limit reached',
      stepExecutionRuntime
    );
  });

  it('does not navigate after a stop, so no further iteration starts', async () => {
    onLoopIteration.mockResolvedValue({ allow: false, reason: 'Usage limit reached' });
    const underTest = createUnderTest([{ id: 'g', onLoopIteration }]);

    await underTest.run();
    await underTest.run();

    expect(iterationBodiesRun()).toBe(1);
    expect(workflowExecutionRuntimeManager.navigateToNextNode).toHaveBeenCalledTimes(1);
    expect(workflowExecutionRuntimeManager.cancelBySystem).toHaveBeenCalledTimes(1);
  });

  it('does not call the guard before the first iteration', async () => {
    onLoopIteration.mockResolvedValue({ allow: true });

    await createUnderTest([{ id: 'g', onLoopIteration }]).run();

    expect(onLoopIteration).not.toHaveBeenCalled();
    expect(iterationBodiesRun()).toBe(1);
  });

  it('does not call the guard after the last iteration', async () => {
    onLoopIteration.mockResolvedValue({ allow: true });

    await runUntilStopped(createUnderTest([{ id: 'g', onLoopIteration }]));

    expect(iterationBodiesRun()).toBe(ITEM_COUNT);
    expect(onLoopIteration).toHaveBeenCalledTimes(ITEM_COUNT - 1);
    expect(workflowExecutionRuntimeManager.cancelBySystem).not.toHaveBeenCalled();
    expect(workflowExecutionRuntimeManager.navigateToNode).toHaveBeenCalledWith('exit');
  });

  it('hands the guard the execution id, the loop step and the accumulated usage', async () => {
    onLoopIteration.mockResolvedValue({ allow: true });
    const underTest = createUnderTest([{ id: 'g', onLoopIteration }]);

    await underTest.run();
    execution.usage = { inputTokens: 300, outputTokens: 80, totalTokens: 380 };
    await underTest.run();

    expect(onLoopIteration).toHaveBeenCalledWith({
      workflowId: 'wf-1',
      spaceId: 'default',
      triggeredBy: 'scheduled',
      executionId: 'exec-1',
      stepId: 'loop',
      loopType: 'foreach',
      iteration: 1,
      usage: { inputTokens: 300, outputTokens: 80, totalTokens: 380 },
    });
  });

  it('runs all iterations when the guard rejects (fail open)', async () => {
    onLoopIteration.mockRejectedValue(new Error('spend read failed'));

    await runUntilStopped(createUnderTest([{ id: 'g', onLoopIteration }]));

    expect(iterationBodiesRun()).toBe(ITEM_COUNT);
    expect(workflowExecutionRuntimeManager.cancelBySystem).not.toHaveBeenCalled();
  });

  it('never calls the guard for a test run', async () => {
    execution.isTestRun = true;
    onLoopIteration.mockResolvedValue({ allow: false, reason: 'Usage limit reached' });

    await runUntilStopped(createUnderTest([{ id: 'g', onLoopIteration }]));

    expect(onLoopIteration).not.toHaveBeenCalled();
    expect(iterationBodiesRun()).toBe(ITEM_COUNT);
  });
});
