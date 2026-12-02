/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StackFrame } from '@kbn/workflows';
import { buildStepExecutionId } from '../../utils';
import type { ForeachReference } from '../extract_referenced_step_ids';
import { loopInputExecutions, type LoopRead } from '../open_loops';
import type { StepExecutionMetadata, WorkflowExecutionState } from '../workflow_execution_state';
import { WorkflowScopeStack } from '../workflow_scope_stack';

const frame = (stepId: string, nodeType: string, scopeId?: string): StackFrame => ({
  stepId,
  nestedScopes: [
    {
      nodeId: `${nodeType}_${stepId}`,
      nodeType,
      ...(scopeId !== undefined ? { scopeId } : {}),
    },
  ],
});

const blankForeach = (): ForeachReference => ({
  item: false,
  items: false,
  index: false,
  total: false,
  itemSteps: new Set(),
  itemsSteps: new Set(),
});

const loopRead = (foreach: Partial<ForeachReference> = {}, unknown = false): LoopRead => ({
  steps: unknown ? null : new Map(),
  contextPaths: unknown ? null : new Set(),
  foreach: { ...blankForeach(), ...foreach },
});

const nestedStack = (): StackFrame[] => [
  frame('outer', 'enter-foreach'),
  frame('iteration-0', 'enter-foreach-iteration'),
  frame('inner', 'enter-foreach'),
  frame('iteration-1', 'enter-foreach-iteration'),
];

const stepTypes: Record<string, string> = {
  outer: 'foreach',
  inner: 'foreach',
  'iteration-0': 'foreach-iteration',
  'iteration-1': 'foreach-iteration',
};

const stateFor = (
  stackFrames: readonly StackFrame[],
  types: Record<string, string>,
  stateByStep: Record<string, Record<string, unknown>> = {}
): WorkflowExecutionState => {
  const byId = new Map<string, StepExecutionMetadata>();
  let scopeStack = WorkflowScopeStack.fromStackFrames([...stackFrames]);
  while (!scopeStack.isEmpty()) {
    const top = scopeStack.getCurrentScope();
    scopeStack = scopeStack.exitScope();
    const id = buildStepExecutionId('exec-1', top.stepId, scopeStack.stackFrames);
    byId.set(id, {
      id,
      stepId: top.stepId,
      stepType: types[top.stepId] ?? 'connector',
      scopeStack: scopeStack.stackFrames,
      state: stateByStep[top.stepId],
    } as StepExecutionMetadata);
  }
  return {
    getWorkflowExecution: () => ({ id: 'exec-1' }),
    getStepExecution: (id: string) => byId.get(id),
  } as unknown as WorkflowExecutionState;
};

const selectedStepIds = (
  stackFrames: readonly StackFrame[],
  read: LoopRead,
  types: Record<string, string> = stepTypes,
  stateByStep: Record<string, Record<string, unknown>> = {}
): string[] =>
  loopInputExecutions(stackFrames, stateFor(stackFrames, types, stateByStep), read).map(
    (execution) => execution.stepId
  );

describe('loopInputExecutions', () => {
  it('loads the closest iteration input for foreach.item', () => {
    expect(selectedStepIds(nestedStack(), loopRead({ item: true }))).toEqual(['iteration-1']);
  });

  it('loads the inner list and the outer item for foreach.items', () => {
    expect(selectedStepIds(nestedStack(), loopRead({ items: true }))).toEqual([
      'inner',
      'iteration-0',
    ]);
  });

  it('loads the named loop list and each enclosing item', () => {
    expect(selectedStepIds(nestedStack(), loopRead({ itemsSteps: new Set(['inner']) }))).toEqual([
      'inner',
      'iteration-0',
    ]);
  });

  it('loads the named loop iteration for steps.<id>.item', () => {
    expect(selectedStepIds(nestedStack(), loopRead({ itemSteps: new Set(['outer']) }))).toEqual([
      'iteration-0',
    ]);
  });

  it('loads the parallel step input when the closest loop is a dynamic parallel', () => {
    const stack = [frame('fan', 'enter-parallel', '1')];
    expect(
      selectedStepIds(
        stack,
        loopRead({ item: true }),
        { fan: 'parallel' },
        { fan: { static: false } }
      )
    ).toEqual(['fan']);
  });

  it('loads every open loop when the scan failed', () => {
    expect(selectedStepIds(nestedStack(), loopRead({}, true))).toEqual([
      'iteration-1',
      'inner',
      'iteration-0',
      'outer',
    ]);
  });
});
