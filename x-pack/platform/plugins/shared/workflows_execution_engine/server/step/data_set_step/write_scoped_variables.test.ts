/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonValue } from '@kbn/utility-types';
import type { EsWorkflowExecution, StackFrame } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import {
  buildVariableStorageId,
  executionIoId,
  MAIN_VARIABLE_SCOPE,
  variableExecutionIoId,
} from '@kbn/workflows/server';
import { type VariableWriteState, writeScopedVariables } from './write_scoped_variables';
import type {
  StepIoRef,
  StepIoService,
  StepIoWriteArgs,
} from '../../workflow_context_manager/step_io_service';
import type { WorkflowExecutionState } from '../../workflow_context_manager/workflow_execution_state';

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

describe('writeScopedVariables', () => {
  let workflowExecution: EsWorkflowExecution;
  let workflowExecutionState: jest.Mocked<VariableWriteState['workflowExecutionState']>;
  let stepIoService: StepIoService;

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
        workflowExecutionState.getWorkflowExecution.mockReturnValue(workflowExecution);
      }
    );
  };

  const publish = (variables: Record<string, unknown>, stackFrames: readonly StackFrame[] = []) =>
    writeScopedVariables({
      variables,
      stackFrames,
      workflowExecutionState,
      stepIoService,
    });

  beforeEach(() => {
    workflowExecution = {
      id: 'testWorkflowExecutionid',
      workflowId: 'test-workflow-id',
      status: ExecutionStatus.RUNNING,
      createdAt: new Date('2025-08-05T19:00:00.000Z').toISOString(),
      startedAt: new Date('2025-08-05T20:00:00.000Z').toISOString(),
    } as EsWorkflowExecution;
    workflowExecutionState = {
      getWorkflowExecution: jest.fn().mockReturnValue(workflowExecution),
      updateWorkflowExecution: jest.fn(),
      getStepExecution: jest.fn(),
      upsertStep: jest.fn(),
      getLatestStepExecution: jest.fn(),
    };
    stepIoService = createVariableAwareStepIoService();
  });

  it('writes each key as variable IO and updates the workflow directory', async () => {
    installWorkflowState();
    publish({ userId: 'alice', count: 2 });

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
    publish({ count: 1 });
    publish({ count: 99 });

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
    publish({ item: 'a', index: 0 });
    publish({ item: 'b', index: 1 });
    publish({ item: 'c', index: 2 });

    expect(Object.keys(workflowExecution.state?.variables ?? {}).sort()).toEqual(['index', 'item']);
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
    workflowExecutionState.getWorkflowExecution.mockReturnValue(workflowExecution);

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

    workflowExecutionState.getLatestStepExecution.mockImplementation((stepId: string) => {
      if (stepId === 'fanOut') {
        return {
          id: 'parallel-exec',
          stepId: 'fanOut',
          state: {
            branches: [{ index: 0, syntheticStepExecutionId: syntheticId }],
          },
        } as unknown as ReturnType<WorkflowExecutionState['getLatestStepExecution']>;
      }
      return undefined;
    });
    workflowExecutionState.getStepExecution.mockImplementation((id: string) => {
      if (id === syntheticId) {
        return { id: syntheticId, stepId: 'branch-0', state: syntheticState } as ReturnType<
          WorkflowExecutionState['getStepExecution']
        >;
      }
      return undefined;
    });
    workflowExecutionState.upsertStep.mockImplementation((step) => {
      if (step.id === syntheticId && step.state?.variables) {
        syntheticState.variables = step.state.variables as Record<string, string>;
      }
    });

    publish({ local: 'branch-only', shared: 'shadow' }, branchFrames);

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
    workflowExecutionState.getLatestStepExecution.mockReturnValue({
      id: 'parallel-exec',
      stepId: 'fanOut',
      state: {
        branches: [{ index: 0 }, { index: 1, syntheticStepExecutionId: syntheticId }],
      },
    } as unknown as ReturnType<WorkflowExecutionState['getLatestStepExecution']>);
    workflowExecutionState.getStepExecution.mockReturnValue({
      id: syntheticId,
      stepId: 'branch-1',
      state: { variables: {} },
    } as unknown as ReturnType<WorkflowExecutionState['getStepExecution']>);

    publish({ onlyInBranch: true }, branchFrames);

    expect(workflowExecution.state?.variables).toEqual({});
  });
});
