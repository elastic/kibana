/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowTokenUsage } from '@kbn/workflows';

/** Outcome of a guard check: let the run or loop continue, or refuse/stop it with a reason. */
export type GuardResult = { allow: true } | { allow: false; reason: string };

/** What a guard sees when a run is about to start. */
export interface RunStartContext {
  workflowId: string;
  spaceId: string;
  /**
   * The execution's `triggeredBy`: `manual`, `scheduled`, `alert`, `workflow-step` (a child started
   * by `workflow.execute` / `workflow.executeAsync`), or the provenance string a plugin caller set.
   */
  triggeredBy: string;
}

/** What a guard sees at a loop boundary, before the next iteration of a foreach or while step. */
export interface LoopIterationContext extends RunStartContext {
  executionId: string;
  /** Id of the foreach or while step. */
  stepId: string;
  loopType: 'foreach' | 'while';
  /** Number of iterations completed so far. The boundary is the one before iteration `iteration + 1`. */
  iteration: number;
  /** The run's accumulated usage so far, including earlier iterations. In memory, not yet persisted. */
  usage: WorkflowTokenUsage | undefined;
}

/**
 * A generic extension point to veto a workflow run before it starts, or to stop a running loop,
 * without the engine knowing why. Guards fail open: a guard that throws or exceeds the engine's
 * timeout is logged and the run proceeds. Guards are never called for test runs.
 *
 * A refused manual or API run is rejected with a `WorkflowExecutionNotAdmittedError` and nothing is
 * persisted. A refused scheduled, event, alert or child run is persisted as `SKIPPED` with the
 * reason. A loop stop ends the run as `CANCELLED` with the reason and `cancelledBy: 'system'`.
 */
export interface ExecutionGuard {
  /** Unique id, used in logs. */
  id: string;
  /** Called once per run, before the execution document is persisted. */
  onRunStart?(context: RunStartContext): Promise<GuardResult>;
  /** Called before each foreach and while iteration after the first. */
  onLoopIteration?(context: LoopIterationContext): Promise<GuardResult>;
}
