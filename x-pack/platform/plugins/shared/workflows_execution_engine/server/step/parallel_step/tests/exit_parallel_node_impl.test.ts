/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonValue } from '@kbn/utility-types';
import {
  buildVariableStorageId,
  executionIoId,
  variableExecutionIoId,
} from '@kbn/workflows/server';
import type { StepExecutionRuntime } from '../../../workflow_context_manager/step_execution_runtime';
import type {
  StepIoRef,
  StepIoService,
  StepIoWriteArgs,
} from '../../../workflow_context_manager/step_io_service';
import type { WorkflowExecutionRuntimeManager } from '../../../workflow_context_manager/workflow_execution_runtime_manager';
import type { WorkflowExecutionState } from '../../../workflow_context_manager/workflow_execution_state';
import { writeScopedVariables } from '../../data_set_step/write_scoped_variables';
import { ExitParallelNodeImpl } from '../exit_parallel_node_impl';
import type { ParallelStepState } from '../types';

jest.mock('../../data_set_step/write_scoped_variables', () => ({
  writeScopedVariables: jest.fn(),
}));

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

describe('ExitParallelNodeImpl', () => {
  const workflowExecutionId = 'testWorkflowExecutionid';
  const branchScope = (index: number) => `enterParallel_fanOut:${index}`;

  let stepRuntime: jest.Mocked<Pick<StepExecutionRuntime, 'getCurrentStepState'>>;
  let workflowRuntime: jest.Mocked<Pick<WorkflowExecutionRuntimeManager, 'navigateToNextNode'>>;
  let workflowExecutionState: jest.Mocked<
    Pick<
      WorkflowExecutionState,
      | 'getStepExecution'
      | 'getWorkflowExecution'
      | 'updateWorkflowExecution'
      | 'upsertStep'
      | 'getLatestStepExecution'
    >
  >;
  let stepIoService: StepIoService;
  let underTest: ExitParallelNodeImpl;

  beforeEach(() => {
    stepRuntime = {
      getCurrentStepState: jest.fn(),
    };
    workflowRuntime = {
      navigateToNextNode: jest.fn(),
    };
    jest.mocked(writeScopedVariables).mockClear();
    workflowExecutionState = {
      getStepExecution: jest.fn(),
      getWorkflowExecution: jest.fn(),
      updateWorkflowExecution: jest.fn(),
      upsertStep: jest.fn(),
      getLatestStepExecution: jest.fn(),
    };
    stepIoService = createVariableAwareStepIoService();
    underTest = new ExitParallelNodeImpl(
      stepRuntime as unknown as StepExecutionRuntime,
      workflowRuntime as unknown as WorkflowExecutionRuntimeManager,
      workflowExecutionState,
      stepIoService
    );
  });

  it('skips promote when parallel state is missing and still advances', async () => {
    stepRuntime.getCurrentStepState.mockReturnValue(undefined);

    await underTest.run();

    expect(writeScopedVariables).not.toHaveBeenCalled();
    expect(workflowRuntime.navigateToNextNode).toHaveBeenCalledTimes(1);
  });

  it('is a no-op promote when branches lack synthetics or directories', async () => {
    stepRuntime.getCurrentStepState.mockReturnValue({
      total: 2,
      startedAt: 1,
      static: false,
      branches: [
        { index: 0, status: 'skipped', started: false },
        { index: 1, status: 'completed', started: true, syntheticStepExecutionId: 'empty-synth' },
      ],
    } as ParallelStepState);
    workflowExecutionState.getStepExecution.mockReturnValue({
      id: 'empty-synth',
      stepId: 'branch-0',
      state: {},
    } as unknown as ReturnType<WorkflowExecutionState['getStepExecution']>);

    await underTest.run();

    expect(writeScopedVariables).not.toHaveBeenCalled();
    expect(stepIoService.readBatch).not.toHaveBeenCalled();
    expect(workflowRuntime.navigateToNextNode).toHaveBeenCalledTimes(1);
  });

  it('promotes last-wins by ascending branch index onto main scope', async () => {
    const scope0 = branchScope(0);
    const scope1 = branchScope(1);
    const who0 = variableExecutionIoId({
      workflowExecutionId,
      scope: scope0,
      name: 'who',
    });
    const who1 = variableExecutionIoId({
      workflowExecutionId,
      scope: scope1,
      name: 'who',
    });
    const only0 = variableExecutionIoId({
      workflowExecutionId,
      scope: scope0,
      name: 'onlyA',
    });

    stepIoService.write({
      ioId: who0,
      executionId: buildVariableStorageId({
        workflowExecutionId,
        scope: scope0,
        name: 'who',
      }),
      contextId: `${scope0}:who`,
      type: 'variable',
      value: 'A',
    });
    stepIoService.write({
      ioId: only0,
      executionId: buildVariableStorageId({
        workflowExecutionId,
        scope: scope0,
        name: 'onlyA',
      }),
      contextId: `${scope0}:onlyA`,
      type: 'variable',
      value: true,
    });
    stepIoService.write({
      ioId: who1,
      executionId: buildVariableStorageId({
        workflowExecutionId,
        scope: scope1,
        name: 'who',
      }),
      contextId: `${scope1}:who`,
      type: 'variable',
      value: 'B',
    });

    stepRuntime.getCurrentStepState.mockReturnValue({
      total: 3,
      startedAt: 1,
      static: false,
      branches: [
        { index: 1, status: 'completed', started: true, syntheticStepExecutionId: 'synth-1' },
        { index: 0, status: 'completed', started: true, syntheticStepExecutionId: 'synth-0' },
        { index: 2, status: 'skipped', started: false },
      ],
    } as ParallelStepState);

    workflowExecutionState.getStepExecution.mockImplementation((id: string) => {
      if (id === 'synth-0') {
        return {
          id,
          stepId: 'branch-0',
          state: { variables: { who: who0, onlyA: only0 } },
        } as unknown as ReturnType<WorkflowExecutionState['getStepExecution']>;
      }
      if (id === 'synth-1') {
        return {
          id,
          stepId: 'branch-1',
          state: { variables: { who: who1 } },
        } as unknown as ReturnType<WorkflowExecutionState['getStepExecution']>;
      }
      return undefined;
    });

    await underTest.run();

    // Index 1 wins for `who`; onlyA comes only from branch 0.
    expect(writeScopedVariables).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: { who: 'B', onlyA: true },
        stackFrames: [],
      })
    );
    expect(workflowRuntime.navigateToNextNode).toHaveBeenCalledTimes(1);
  });
});
