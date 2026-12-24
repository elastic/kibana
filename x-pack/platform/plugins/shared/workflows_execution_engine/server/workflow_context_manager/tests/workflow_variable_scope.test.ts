/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StackFrame } from '@kbn/workflows';
import { MAIN_VARIABLE_SCOPE, variableExecutionIoId } from '@kbn/workflows/server';
import type { WorkflowExecutionState } from '../workflow_execution_state';
import {
  buildVariableScopeToken,
  listParallelEnterScopes,
  resolveVisibleVariableBindings,
  resolveVisibleVariableDirectory,
} from '../workflow_variable_scope';

describe('workflow variable scope', () => {
  const branchFrames = (scopeId: string): StackFrame[] => [
    {
      stepId: 'fanOut',
      nestedScopes: [
        {
          nodeId: 'enterParallel_fanOut',
          nodeType: 'enter-parallel',
          scopeId,
        },
      ],
    },
  ];

  it('lists enter-parallel scopes outermost first with the owning step id', () => {
    const frames: StackFrame[] = [
      {
        stepId: 'outer',
        nestedScopes: [{ nodeId: 'enterParallel_outer', nodeType: 'enter-parallel', scopeId: '0' }],
      },
      {
        stepId: 'inner',
        nestedScopes: [{ nodeId: 'enterParallel_inner', nodeType: 'enter-parallel', scopeId: '1' }],
      },
    ];

    expect(listParallelEnterScopes(frames)).toEqual([
      { nodeId: 'enterParallel_outer', stepId: 'outer', scopeId: '0' },
      { nodeId: 'enterParallel_inner', stepId: 'inner', scopeId: '1' },
    ]);
  });

  it('uses main scope outside parallel and a lineage token inside a branch', () => {
    expect(buildVariableScopeToken([])).toBe(MAIN_VARIABLE_SCOPE);
    expect(buildVariableScopeToken(branchFrames('2'))).toBe('enterParallel_fanOut:2');
  });

  it('merges main then branch directories with branch shadowing', () => {
    const mainShared = variableExecutionIoId({
      workflowExecutionId: 'run-1',
      scope: MAIN_VARIABLE_SCOPE,
      name: 'shared',
    });
    const mainOnly = variableExecutionIoId({
      workflowExecutionId: 'run-1',
      scope: MAIN_VARIABLE_SCOPE,
      name: 'mainOnly',
    });
    const branchShared = variableExecutionIoId({
      workflowExecutionId: 'run-1',
      scope: 'enterParallel_fanOut:0',
      name: 'shared',
    });
    const branchOnly = variableExecutionIoId({
      workflowExecutionId: 'run-1',
      scope: 'enterParallel_fanOut:0',
      name: 'branchOnly',
    });

    const state = {
      getWorkflowExecution: jest.fn().mockReturnValue({
        state: {
          variables: {
            shared: mainShared,
            mainOnly,
          },
        },
      }),
      getLatestStepExecution: jest.fn().mockReturnValue({
        id: 'parallel-exec',
        stepId: 'fanOut',
        state: {
          branches: [{ index: 0, syntheticStepExecutionId: 'synthetic-0' }],
        },
      }),
      getStepExecution: jest.fn().mockImplementation((id: string) => {
        if (id === 'synthetic-0') {
          return {
            id,
            stepId: 'branch-0',
            state: {
              variables: {
                shared: branchShared,
                branchOnly,
              },
            },
          };
        }
        return undefined;
      }),
    } as unknown as WorkflowExecutionState;

    expect(resolveVisibleVariableDirectory(state, branchFrames('0'))).toEqual({
      shared: branchShared,
      mainOnly,
      branchOnly,
    });
    expect(resolveVisibleVariableBindings(state, branchFrames('0'))).toEqual({
      shared: { ioId: branchShared, scope: 'enterParallel_fanOut:0' },
      mainOnly: { ioId: mainOnly, scope: MAIN_VARIABLE_SCOPE },
      branchOnly: { ioId: branchOnly, scope: 'enterParallel_fanOut:0' },
    });
  });

  it('returns only the main directory after join (no branch frames)', () => {
    const mainShared = variableExecutionIoId({
      workflowExecutionId: 'run-1',
      scope: MAIN_VARIABLE_SCOPE,
      name: 'shared',
    });
    const state = {
      getWorkflowExecution: jest.fn().mockReturnValue({
        state: { variables: { shared: mainShared } },
      }),
      getLatestStepExecution: jest.fn(),
      getStepExecution: jest.fn(),
    } as unknown as WorkflowExecutionState;

    expect(resolveVisibleVariableDirectory(state, [])).toEqual({ shared: mainShared });
    expect(state.getLatestStepExecution).not.toHaveBeenCalled();
  });

  it('returns undefined when the workflow has no directory (legacy path)', () => {
    const state = {
      getWorkflowExecution: jest.fn().mockReturnValue({ state: undefined }),
      getLatestStepExecution: jest.fn(),
      getStepExecution: jest.fn(),
    } as unknown as WorkflowExecutionState;

    expect(resolveVisibleVariableDirectory(state, branchFrames('0'))).toBeUndefined();
  });
});
