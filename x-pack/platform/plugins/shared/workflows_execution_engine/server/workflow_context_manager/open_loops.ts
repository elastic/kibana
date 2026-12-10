/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StackFrame } from '@kbn/workflows';
import type { ContextReferences } from './extract_referenced_step_ids';
import type { StepExecutionMetadata, WorkflowExecutionState } from './workflow_execution_state';
import { WorkflowScopeStack } from './workflow_scope_stack';
import { ITERATION_STEP_TYPE } from '../step/foreach_step/utils';
import { buildStepExecutionId } from '../utils';

/** The part of a scan result that decides which loop document to load. */
export type LoopRead = Pick<ContextReferences, 'steps' | 'contextPaths' | 'foreach'>;

/**
 * One open loop, innermost first.
 * `iteration` is the synthetic step whose input is `{ item }`.
 * A dynamic parallel has no iteration step; its item is `items[index]` on `step`.
 */
export interface OpenLoop {
  step: StepExecutionMetadata;
  iteration?: StepExecutionMetadata;
  scopeId?: string;
}

/**
 * Open foreach and dynamic-parallel loops, innermost first.
 * An iteration frame is paired with the foreach frame it sits inside.
 */
export function openLoops(
  stackFrames: readonly StackFrame[],
  state: WorkflowExecutionState
): OpenLoop[] {
  const loops: OpenLoop[] = [];
  let scopeStack = WorkflowScopeStack.fromStackFrames([...stackFrames]);
  const workflowExecutionId = state.getWorkflowExecution().id;
  let pendingIteration: StepExecutionMetadata | undefined;

  while (!scopeStack.isEmpty()) {
    const topFrame = scopeStack.getCurrentScope();
    scopeStack = scopeStack.exitScope();
    const stepExecution = state.getStepExecution(
      buildStepExecutionId(workflowExecutionId, topFrame.stepId, scopeStack.stackFrames)
    );
    if (stepExecution?.stepType === ITERATION_STEP_TYPE) {
      pendingIteration = stepExecution;
    } else if (stepExecution?.stepType === 'foreach') {
      loops.push({ step: stepExecution, iteration: pendingIteration, scopeId: topFrame.scopeId });
      pendingIteration = undefined;
    } else if (isDynamicParallel(stepExecution)) {
      loops.push({ step: stepExecution, scopeId: topFrame.scopeId });
      pendingIteration = undefined;
    }
  }

  return loops;
}

/**
 * Step executions whose input must be loaded for these loop reads.
 * `foreach.item` is the closest iteration input. `foreach.items` is the closest
 * foreach input plus each enclosing loop's item. A named step loads that loop.
 * A failed scan loads every open loop.
 */
export function loopInputExecutions(
  stackFrames: readonly StackFrame[],
  state: WorkflowExecutionState,
  nodeRefs: LoopRead,
  conditionRefs?: LoopRead
): StepExecutionMetadata[] {
  if (!readsLoopInput(nodeRefs) && !readsLoopInput(conditionRefs)) {
    return [];
  }
  return selectLoopInputs(openLoops(stackFrames, state), nodeRefs, conditionRefs);
}

const isDynamicParallel = (
  step: StepExecutionMetadata | undefined
): step is StepExecutionMetadata => step?.stepType === 'parallel' && step.state?.static !== true;

const isUnknownScan = (refs: LoopRead | undefined): boolean =>
  !!refs && refs.steps === null && refs.contextPaths === null;

const readsLoopInput = (refs: LoopRead | undefined): boolean =>
  !!refs &&
  (isUnknownScan(refs) ||
    refs.foreach.item ||
    refs.foreach.items ||
    refs.foreach.itemSteps.size > 0 ||
    refs.foreach.itemsSteps.size > 0);

/** The document that holds `item`: the iteration snapshot, or the loop step when there is none. */
const itemExecution = (loop: OpenLoop): StepExecutionMetadata => loop.iteration ?? loop.step;

const unionSteps = (
  left: ReadonlySet<string>,
  right: ReadonlySet<string> | undefined
): Set<string> => {
  const stepIds = new Set(left);
  if (right) {
    for (const stepId of right) {
      stepIds.add(stepId);
    }
  }
  return stepIds;
};

const flag = (
  nodeRefs: LoopRead,
  conditionRefs: LoopRead | undefined,
  field: 'item' | 'items'
): boolean => nodeRefs.foreach[field] || !!conditionRefs?.foreach[field];

function selectLoopInputs(
  loops: readonly OpenLoop[],
  nodeRefs: LoopRead,
  conditionRefs?: LoopRead
): StepExecutionMetadata[] {
  if (loops.length === 0) {
    return [];
  }
  if (isUnknownScan(nodeRefs) || isUnknownScan(conditionRefs)) {
    return loops.flatMap((loop) => (loop.iteration ? [loop.iteration, loop.step] : [loop.step]));
  }

  const selected: StepExecutionMetadata[] = [];
  const closest = loops[0];
  if (closest && flag(nodeRefs, conditionRefs, 'item')) {
    selected.push(...itemInputs(closest, loops));
  }
  if (closest && flag(nodeRefs, conditionRefs, 'items')) {
    selected.push(...listInputs(closest, loops));
  }
  for (const stepId of unionSteps(nodeRefs.foreach.itemSteps, conditionRefs?.foreach.itemSteps)) {
    const loop = loops.find((candidate) => candidate.step.stepId === stepId);
    if (loop) {
      selected.push(itemExecution(loop));
    }
  }
  for (const stepId of unionSteps(nodeRefs.foreach.itemsSteps, conditionRefs?.foreach.itemsSteps)) {
    const loop = loops.find((candidate) => candidate.step.stepId === stepId);
    if (loop) {
      selected.push(...listInputs(loop, loops));
    }
  }
  return selected;
}

/**
 * Closest `foreach.item`.
 * An iteration snapshot is enough on its own. A dynamic parallel stores the branch
 * item on its own input. A foreach that never stored an iteration snapshot keeps
 * the list on the step, and an inner expression may re-evaluate `{{ foreach.item }}`
 * against an outer list, so every open list is loaded.
 */
function itemInputs(closest: OpenLoop, loops: readonly OpenLoop[]): StepExecutionMetadata[] {
  if (closest.iteration || closest.step.stepType === 'parallel') {
    return [itemExecution(closest)];
  }
  return loops.map((loop) => loop.step);
}

/**
 * A loop's list document, plus each enclosing loop's item.
 * A legacy inner foreach stored only `foreach: '{{ foreach.item }}'`.
 * Rebuilding that list needs the outer item, which is built first.
 */
function listInputs(loop: OpenLoop, loops: readonly OpenLoop[]): StepExecutionMetadata[] {
  const index = loops.indexOf(loop);
  const enclosing = index < 0 ? [] : loops.slice(index + 1);
  return [loop.step, ...enclosing.map((outer) => itemExecution(outer))];
}
