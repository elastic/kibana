/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonValue } from '@kbn/utility-types';
import type {
  EsWorkflowExecution,
  EsWorkflowStepExecution,
  StackFrame,
  WorkflowTokenUsage,
} from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import type { GraphNodeUnion } from '@kbn/workflows/graph';
import { ExecutionError, executionIoId } from '@kbn/workflows/server';
import { buildStepIoContextId } from './parallel_branch_scope';
import type { StepIoBatchValue, StepIoService } from './step_io_service';
import type { WorkflowContextManager } from './workflow_context_manager';
import type { WorkflowExecutionState } from './workflow_execution_state';
import type { RuntimeGraphView } from './workflow_runtime_graph';
import { WorkflowScopeStack } from './workflow_scope_stack';
import { SecretScrubbingError } from '../secrets/secret_scrubber';
import { safeOutputSize, STEP_SIZE_LIMIT_EXCEEDED, toExecutionError } from '../step/errors';
import { extractConnectorId, extractTokenUsage, parseDuration, renderDuration } from '../utils';

import type { IWorkflowEventLogger } from '../workflow_event_logger';

/** Step-state flag set when this step execution first records its input. */
export const INPUT_RECORDED_STATE_KEY = '__inputRecorded';

interface StepExecutionRuntimeInit {
  contextManager: WorkflowContextManager;
  workflowExecutionState: WorkflowExecutionState;
  stepIoService: StepIoService;
  workflowExecutionGraph: RuntimeGraphView;
  stepLogger: IWorkflowEventLogger;
  stepExecutionId: string;
  node: GraphNodeUnion;
  stackFrames: StackFrame[];
}

/**
 * Manages the runtime execution state of a workflow, including step execution, results, and transitions.
 *
 * The `StepExecutionRuntime` class is responsible for orchestrating the execution of workflow steps,
 * tracking their statuses, results, and runtime states, and updating the overall workflow execution status.
 * It maintains the topological order of steps, supports step navigation, and interacts with repositories to persist
 * execution data.
 *
 * Key responsibilities:
 * - Tracks execution status, results, and runtime state for each workflow step.
 * - Navigates between steps according to topological order, skipping steps as needed.
 * - Initiates and finalizes step and workflow executions, updating persistent storage.
 * - Handles workflow completion and error propagation.
 * - Creates APM traces compatible with APM TraceWaterfall embeddable
 *
 * @remarks
 * This class assumes that workflow steps are represented as nodes in a directed acyclic graph (DAG),
 * and uses topological sorting to determine execution order.
 */
export class StepExecutionRuntime {
  private workflowExecutionState: WorkflowExecutionState;
  private stepIoService: StepIoService;
  private runtimeGraph: RuntimeGraphView;
  private stackFrames: StackFrame[];

  public contextManager: WorkflowContextManager;
  public readonly stepExecutionId: string;
  public readonly stepLogger: IWorkflowEventLogger;
  public readonly node: GraphNodeUnion;
  public readonly abortController = new AbortController();

  public get scopeStack(): WorkflowScopeStack {
    return WorkflowScopeStack.fromStackFrames(this.stackFrames);
  }

  public get stepExecution(): EsWorkflowStepExecution | undefined {
    return this.workflowExecutionState.getStepExecution(this.stepExecutionId);
  }

  /** True once this step execution has recorded its input. Step state holds the flag. */
  public get isInputRecorded(): boolean {
    return this.getCurrentStepState()?.[INPUT_RECORDED_STATE_KEY] === true;
  }

  public get workflowExecution() {
    return this.workflowExecutionState.getWorkflowExecution();
  }

  private get topologicalOrder(): string[] {
    return this.runtimeGraph.topologicalOrder;
  }

  private getStepName(): string {
    if (
      'configuration' in this.node &&
      this.node.configuration != null &&
      typeof this.node.configuration === 'object' &&
      'name' in this.node.configuration
    ) {
      const rawName = this.node.configuration.name;
      if (typeof rawName === 'string') {
        return rawName;
      }
    }

    return this.node.stepId;
  }

  constructor(stepExecutionRuntimeInit: StepExecutionRuntimeInit) {
    this.runtimeGraph = stepExecutionRuntimeInit.workflowExecutionGraph;
    this.contextManager = stepExecutionRuntimeInit.contextManager;

    // Use workflow execution ID as traceId for APM compatibility
    this.stepLogger = stepExecutionRuntimeInit.stepLogger;
    this.workflowExecutionState = stepExecutionRuntimeInit.workflowExecutionState;
    this.stepIoService = stepExecutionRuntimeInit.stepIoService;
    this.node = stepExecutionRuntimeInit.node;
    this.stepExecutionId = stepExecutionRuntimeInit.stepExecutionId;
    this.stackFrames = stepExecutionRuntimeInit.stackFrames;
  }

  /** Returns the rendered step `timeout` in milliseconds, or undefined when the node has none. */
  public getStepTimeoutMs(): number | undefined {
    if (
      !('configuration' in this.node) ||
      this.node.configuration == null ||
      typeof this.node.configuration !== 'object' ||
      !('timeout' in this.node.configuration) ||
      typeof this.node.configuration.timeout !== 'string'
    ) {
      return undefined;
    }

    return parseDuration(
      renderDuration(this.node.configuration.timeout, (value) =>
        this.contextManager.renderValueAccordingToContext(value)
      )
    );
  }

  public get error(): ExecutionError | undefined {
    const errorInStep = this.workflowExecutionState.getStepExecution(this.stepExecutionId)?.error;
    return errorInStep ? new ExecutionError(errorInStep) : undefined;
  }

  public stepExecutionExists(): boolean {
    return !!this.workflowExecutionState.getStepExecution(this.stepExecutionId);
  }

  /** Reads this step's input. A missing step execution returns `undefined`. */
  public async getCurrentStepInput(): Promise<unknown> {
    return this.readCurrent('input');
  }

  /** Reads this step's output. A missing step execution returns `undefined`. */
  public async getCurrentStepOutput(): Promise<unknown> {
    return this.readCurrent('output');
  }

  /** Reads this step's error from the step execution. A missing step execution returns `undefined`. */
  public getCurrentStepError(): ExecutionError | undefined {
    return this.stepExecution?.error ? new ExecutionError(this.stepExecution.error) : undefined;
  }

  private stepIoContextId(): string {
    return buildStepIoContextId(this.node.stepId, this.stackFrames);
  }

  private async readCurrent(type: 'input' | 'output'): Promise<StepIoBatchValue | undefined> {
    if (!this.stepExecutionExists()) {
      return undefined;
    }
    const ioId = executionIoId(type, this.stepExecutionId);
    const values = await this.stepIoService.readBatch([
      { ioId, contextId: this.stepIoContextId(), type },
    ]);
    return values.get(ioId);
  }

  public getCurrentStepState(): Record<string, unknown> | undefined {
    return this.workflowExecutionState.getStepExecution(this.stepExecutionId)?.state;
  }

  public setCurrentStepState(state: Record<string, unknown> | undefined): void {
    const stepId = this.node.stepId;
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId,
      state: this.stateWithInputRecordedFlag(state),
    });
  }

  public startStep(): void {
    const stepId = this.node.stepId;
    const stepStartedAt = new Date();
    // Capture before upsert: the write below sets startedAt, so a later read cannot
    // tell a first start from a durable poll resume of the same step execution.
    const alreadyStarted = this.stepExecution?.startedAt != null;

    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId: this.node.stepId,
      stepType: this.node.stepType,
      scopeStack: this.stackFrames,
      topologicalIndex: this.topologicalOrder.indexOf(this.node.id),
      status: ExecutionStatus.RUNNING,
      startedAt: this.stepExecution?.startedAt ?? stepStartedAt.toISOString(),
    });
    if (!alreadyStarted) {
      this.logStepStart(stepId, this.stepExecutionId);
    }
  }

  public setInput(input: Record<string, unknown>): void {
    const inputDoc = this.stepIoService.write({
      ioId: executionIoId('input', this.stepExecutionId),
      executionId: this.stepExecutionId,
      contextId: this.stepIoContextId(),
      type: 'input',
      value: this.scrubSecrets(input) as JsonValue,
    });
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      inputId: inputDoc.id,
      inputSize: inputDoc.size,
    });

    if (this.isInputRecorded) {
      return;
    }
    this.setCurrentStepState({
      ...(this.getCurrentStepState() ?? {}),
      [INPUT_RECORDED_STATE_KEY]: true,
    });
  }

  /**
   * Keeps the input-recorded flag across a state replacement. Clearing state
   * drops it, because that step execution is finished.
   */
  private stateWithInputRecordedFlag(
    state: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined {
    if (state === undefined || !this.isInputRecorded) {
      return state;
    }
    return { ...state, [INPUT_RECORDED_STATE_KEY]: true };
  }

  /** Stamps the optional HITL audit envelope on the in-memory step doc (flushed with the next step write). */
  public stampHitlAudit(hitl: NonNullable<EsWorkflowStepExecution['hitl']>): void {
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      hitl,
    });
  }

  /**
   * Marks the step as COMPLETED.
   *
   * Lifecycle vs IO split: the lifecycle write (status, finishedAt,
   * executionTimeMs) goes through `WorkflowExecutionState.upsertStep` here
   * directly; the IO write (output, optional size) goes through the IO
   * service. Both calls happen synchronously on the same tick, so the
   * persistence loop cannot interleave between them — the flush queue
   * receives one merged entry per step id, identical to the previous
   * single-call shape.
   *
   * @param sizeBytes Optional pre-measured output size (Layer 2 enforcement)
   *   forwarded to the IO service for eviction/telemetry. Omit when the
   *   step has no output to size.
   */
  public finishStep(stepOutput?: unknown, sizeBytes?: number): void {
    // Before anything is saved: an output that cannot be checked fails the step.
    const output = this.scrubSecrets(stepOutput);
    // A mask can be longer or shorter than the value it replaces.
    const outputSize =
      sizeBytes !== undefined && output !== stepOutput
        ? (safeOutputSize(output) ?? undefined)
        : sizeBytes;
    const startedStepExecution = this.workflowExecutionState.getStepExecution(this.stepExecutionId);
    const finishedAt = new Date().toISOString();
    const executionTimeMs = startedStepExecution?.startedAt
      ? new Date(finishedAt).getTime() - new Date(startedStepExecution.startedAt).getTime()
      : undefined;

    const usage = this.recordTokenUsage(output);

    const outputDoc = this.stepIoService.write({
      ioId: executionIoId('output', this.stepExecutionId),
      executionId: this.stepExecutionId,
      contextId: this.stepIoContextId(),
      type: 'output',
      value: (output ?? null) as JsonValue | null,
      sizeBytes: outputSize,
    });
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      status: ExecutionStatus.COMPLETED,
      finishedAt,
      ...(usage ? { usage } : {}),
      ...(executionTimeMs !== undefined ? { executionTimeMs } : {}),
      outputId: outputDoc.id,
      outputSize: outputDoc.size,
    });
    this.logStepComplete({
      id: this.stepExecutionId,
      status: ExecutionStatus.COMPLETED,
      finishedAt,
      executionTimeMs,
    });
  }

  /**
   * Marks the step as FAILED.
   *
   * Same lifecycle/IO split as {@link finishStep}: status / error /
   * scopeStack / timing go through state, the FAILED-step output goes through
   * the IO service. Atomicity is preserved because the two writes share a
   * synchronous tick.
   *
   * @param error - The error that caused the step to fail.
   * @param partialOutput - Optional partial output to persist alongside the
   *   failure (e.g. token-usage metadata accumulated before a stream errored).
   *   When provided it is stored via the IO service instead of the usual
   *   `null` sentinel, so downstream readers can still reach
   *   `steps.x.output.metadata.usage`, and any reported token usage is rolled
   *   into the per-execution total.
   */
  public failStep(error: Error, partialOutput?: unknown): void {
    // Guardrail: this is the single choke point where a thrown error becomes the persisted
    // error for both the step and the workflow execution. The persisted shape is constrained by
    // `BaseSerializedErrorSchema` (`type` / `message` / optional `details` / optional `retryable`)
    // and produced by `toSerializableObject`, which only ever serializes those fields. So arbitrary instance
    // fields a custom error may carry — e.g. `KibanaApiCallError.body`/`.headers` holding a full
    // parsed HTTP response — are never written to ES; only what an error explicitly puts in
    // `details` is persisted (`KibanaApiCallError` deliberately limits this to the safe `status`).
    // (Covered by `step_execution_runtime.test.ts` > failStep > "persists status in details ...".)
    const executionError = toExecutionError(error);

    this.workflowExecutionState.setLastFailedStepContext({
      stepId: this.node.stepId,
      stepName: this.getStepName(),
      stepExecutionId: this.stepExecutionId,
    });

    const startedStepExecution = this.workflowExecutionState.getStepExecution(this.stepExecutionId);
    const finishedAt = new Date().toISOString();
    const executionTimeMs = startedStepExecution?.startedAt
      ? new Date(finishedAt).getTime() - new Date(startedStepExecution.startedAt).getTime()
      : undefined;

    const savedOutput = this.scrubSecretsOrDrop(partialOutput);
    const usage = this.recordTokenUsage(savedOutput);
    const outputDoc = this.stepIoService.write({
      ioId: executionIoId('output', this.stepExecutionId),
      executionId: this.stepExecutionId,
      contextId: this.stepIoContextId(),
      type: 'output',
      value: savedOutput !== undefined ? (savedOutput as JsonValue) : null,
    });
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId: this.node.stepId,
      stepType: this.node.stepType,
      status: ExecutionStatus.FAILED,
      scopeStack: this.stackFrames,
      error: executionError.toSerializableObject(),
      finishedAt,
      ...(usage ? { usage } : {}),
      ...(executionTimeMs !== undefined ? { executionTimeMs } : {}),
      outputId: outputDoc.id,
      outputSize: outputDoc.size,
    });
    this.logStepFail(executionError);
  }

  /**
   * Marks the step as TIMED_OUT.
   *
   * Used when a deadline aborts the step's in-flight work before it could
   * write its own terminal status (e.g. a parallel branch killed by
   * `branch-timeout`). Unlike {@link failStep}, this does NOT set the
   * workflow-level error: the owner of the deadline (the parallel step)
   * accounts for the timeout itself and decides final disposition, so a leaked
   * workflow error here would be escalated by the execution loop's
   * `catchError` and fail the whole workflow. The lifecycle / IO split mirrors
   * {@link failStep}.
   *
   * @param error - The timeout error to record on the step execution.
   */
  public timeoutStep(error: Error): void {
    const executionError = ExecutionError.fromError(error);
    const serializedError = executionError.toSerializableObject();

    const startedStepExecution = this.workflowExecutionState.getStepExecution(this.stepExecutionId);
    const finishedAt = new Date().toISOString();
    const executionTimeMs = startedStepExecution?.startedAt
      ? new Date(finishedAt).getTime() - new Date(startedStepExecution.startedAt).getTime()
      : undefined;

    const outputDoc = this.stepIoService.write({
      ioId: executionIoId('output', this.stepExecutionId),
      executionId: this.stepExecutionId,
      contextId: this.stepIoContextId(),
      type: 'output',
      value: null,
    });
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId: this.node.stepId,
      stepType: this.node.stepType,
      status: ExecutionStatus.TIMED_OUT,
      scopeStack: this.stackFrames,
      finishedAt,
      error: serializedError,
      ...(executionTimeMs !== undefined ? { executionTimeMs } : {}),
      outputId: outputDoc.id,
      outputSize: outputDoc.size,
    });
    this.logStepFail(executionError);
  }

  /**
   * The value without the secret values of this run, which is how everything a step saves must
   * pass. Throws `SecretScrubbingError` when it cannot be checked.
   */
  private scrubSecrets(value: unknown): unknown {
    const scrubber = this.contextManager.getDependencies().workflowSecrets?.scrubber;
    return scrubber ? scrubber.scrub(value) : value;
  }

  /** The same, but a value that cannot be checked is dropped: a failing step must not fail again. */
  private scrubSecretsOrDrop(value: unknown): unknown {
    try {
      return this.scrubSecrets(value);
    } catch (error) {
      if (error instanceof SecretScrubbingError) {
        return undefined;
      }
      throw error;
    }
  }

  /**
   * Normalizes any LLM token usage the step reported (`output.metadata.usage`)
   * into both the per-execution total and a per-step entry. Returns the
   * normalized usage so the caller can persist it on the step execution. No-op
   * (returns `undefined`) for steps that don't report usage. Shared by
   * `finishStep` (full output) and `failStep` (partial output before a failure).
   */
  private recordTokenUsage(stepOutput: unknown): WorkflowTokenUsage | undefined {
    const usage = extractTokenUsage(stepOutput);
    this.workflowExecutionState.accumulateUsage(usage);
    if (usage) {
      const connectorId = extractConnectorId(stepOutput);
      this.workflowExecutionState.recordStepUsage({
        stepId: this.node.stepId,
        ...(connectorId ? { connectorId } : {}),
        ...usage,
      });
    }
    return usage;
  }

  /**
   * Attempts to enter a wait state for the step execution based on a relative delay duration.
   * If the step is already waiting and its stored `resumeAt` has passed, it exits the wait.
   * A re-entry before that time stays parked, so an earlier scheduler tick cannot shorten it.
   *
   * @param delay - The delay duration as a string (e.g., "5s", "1m", "2h").
   * @returns A boolean indicating whether the step is waiting (true) or has exited the wait (false).
   */
  public tryEnterDelay(delay: string): boolean {
    return this.tryEnterWaitUntil(new Date(new Date().getTime() + parseDuration(delay)));
  }

  /**
   * Attempts to enter a wait state for the step execution.
   * If the step is already waiting on a timer whose `resumeAt` has passed, it clears that
   * sentinel and returns false (exit wait). A timer re-entered before `resumeAt` stays parked
   * and returns true — a parallel floor tick or an earlier sibling `resumeAt` must not finish it.
   *
   * "Already waiting" is detected by two complementary signals:
   * - `state.resumeAt` is present: used by timer-based waits (e.g. `wait` step) where a resume
   *   date is written on entry and cleared on exit.
   * - `stepExecution.status === waitingStatus`: used by indefinite waits (e.g. `waitForInput`)
   *   where no `resumeAt` is written but the status alone marks the wait.
   *
   * @param resumeDate - When provided, stored as `resumeAt` so the scheduler can wake the step
   *   at that time. Omit for indefinite waits triggered externally (e.g. resume API).
   * @param waitingStatus - Status to set while waiting. Defaults to `ExecutionStatus.WAITING`.
   * @returns `true` if the step is waiting, `false` if it has exited a wait.
   */
  public tryEnterWaitUntil(
    resumeDate?: Date,
    waitingStatus: ExecutionStatus = ExecutionStatus.WAITING
  ): boolean {
    // For timer-based waits, resumeAt is the sole sentinel (written on entry, cleared on exit).
    // For indefinite waits (no resumeDate), status is the sentinel since no resumeAt is written.
    const alreadyWaiting =
      resumeDate != null
        ? this.stepExecution?.state?.resumeAt != null
        : this.stepExecution?.status === waitingStatus;

    if (alreadyWaiting) {
      if (resumeDate != null && this.isStoredResumeAtPending()) {
        return true;
      }
      const newState = { ...(this.stepExecution?.state || {}) };
      delete newState.resumeAt;
      this.workflowExecutionState.upsertStep({
        id: this.stepExecutionId,
        state: Object.keys(newState).length ? newState : undefined,
      });
      return false;
    }

    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId: this.node.stepId,
      stepType: this.node.stepType,
      scopeStack: this.stackFrames,
      topologicalIndex: this.topologicalOrder.indexOf(this.node.id),
      startedAt: this.stepExecution?.startedAt || new Date().toISOString(),
      status: waitingStatus,
      state: this.buildWaitState(resumeDate),
    });
    return true;
  }

  /**
   * True when a timer wait's stored `resumeAt` is still in the future. Re-entering the step
   * before then (another branch's wake, a concurrency floor tick) must leave the wait parked.
   */
  private isStoredResumeAtPending(): boolean {
    const resumeAt = this.stepExecution?.state?.resumeAt;
    if (typeof resumeAt !== 'string') {
      return false;
    }
    const resumeAtMs = new Date(resumeAt).getTime();
    return Number.isFinite(resumeAtMs) && new Date().getTime() < resumeAtMs;
  }

  /**
   * Builds the step state for entering a wait. When a resumeDate is provided (timer-based),
   * adds resumeAt to existing state. When omitted (indefinite), explicitly strips any residual
   * resumeAt so a prior timer sentinel cannot leak into an indefinite wait record.
   */
  private buildWaitState(resumeDate: Date | undefined): Record<string, unknown> | undefined {
    const existing = this.stepExecution?.state ?? {};
    if (resumeDate) {
      return { ...existing, resumeAt: resumeDate.toISOString() };
    }
    const { resumeAt: _stripped, ...rest } = existing;
    return Object.keys(rest).length ? rest : undefined;
  }

  /**
   * Unconditionally enters (or re-enters) a wait state until `resumeDate`,
   * merging `additionalState` into the persisted step state.
   *
   * Unlike {@link tryEnterWaitUntil}, this does NOT toggle: every call writes
   * `status: WAITING` and `resumeAt`. Use this for steps that re-enter the
   * wait loop on every iteration (e.g. durable poll steps), where the
   * "are we already waiting?" detection is owned by the caller (typically via
   * an engine-bookkeeping field stored alongside `additionalState`).
   *
   * @param resumeDate When the step should be woken via the resume task.
   * @param additionalState Fields to merge into the persisted step state. The
   *   engine writes `resumeAt` itself; callers do not need to pass it.
   * @param forceTaskSchedule When true, {@link handle_execution_delay} schedules a Task Manager
   *   resume even if the sleep is under its 5 s in-process threshold. Durable poll steps set this
   *   after the first continuation so sub-5 s poll intervals do not pin the worker.
   */
  public enterWaitUntil(
    resumeDate: Date,
    additionalState?: Record<string, unknown>,
    forceTaskSchedule?: boolean
  ): void {
    const existing = this.stepExecution?.state ?? {};
    const nextState: Record<string, unknown> = {
      ...existing,
      ...(additionalState ?? {}),
      resumeAt: resumeDate.toISOString(),
      forceTaskSchedule,
    };
    // `undefined` cannot round-trip through JSON persistence — a spread of
    // `{ __authorState: undefined }` would otherwise leave a stale key from
    // `existing`. Strip keys whose merged value is explicitly `undefined`.
    for (const key of Object.keys(nextState)) {
      if (nextState[key] === undefined) {
        delete nextState[key];
      }
    }
    this.workflowExecutionState.upsertStep({
      id: this.stepExecutionId,
      stepId: this.node.stepId,
      stepType: this.node.stepType,
      scopeStack: this.stackFrames,
      topologicalIndex: this.topologicalOrder.indexOf(this.node.id),
      startedAt: this.stepExecution?.startedAt || new Date().toISOString(),
      status: ExecutionStatus.WAITING,
      state: nextState,
    });
  }

  /** Modifies workflow-level execution state. Use sparingly — prefer step output for step-scoped data. */
  public updateWorkflowExecution(update: Partial<EsWorkflowExecution>): void {
    this.workflowExecutionState.updateWorkflowExecution(update);
  }

  private logStepStart(stepId: string, stepExecutionId: string): void {
    this.stepLogger?.logInfo(`Step '${stepId}' started`, {
      workflow: { step_id: stepId, step_execution_id: stepExecutionId },
      event: { action: 'step-start', category: ['workflow', 'step'] },
      tags: ['workflow', 'step', 'start'],
      labels: {
        step_type: this.node.stepType,
        connector_type: this.node.stepType,
        step_name: this.node.stepId,
        step_id: stepId,
      },
    });
  }

  private logStepComplete(step: Partial<EsWorkflowStepExecution>): void {
    const isSuccess = step?.status === ExecutionStatus.COMPLETED;
    const stepId = this.node.stepId;
    this.stepLogger?.logInfo(`Step '${stepId}' ${isSuccess ? 'completed' : 'failed'}`, {
      workflow: { step_id: stepId, step_execution_id: step.id },
      event: {
        action: 'step-complete',
        category: ['workflow', 'step'],
        outcome: isSuccess ? 'success' : 'failure',
      },
      tags: ['workflow', 'step', 'complete'],
      labels: {
        step_type: this.node.stepType,
        connector_type: this.node.stepType,
        step_name: this.node.stepId,
        step_id: this.node.stepId,
        execution_time_ms: step.executionTimeMs,
      },
      ...(step.error && {
        error: step.error,
      }),
    });
  }

  private logStepFail(executionError: ExecutionError): void {
    const stepName = this.node.stepId;
    const stepType = this.node.stepType || 'unknown';

    const message = `Step '${stepName}' failed: ${executionError.message}`;

    const tags = ['workflow', 'step', 'fail'];
    if (executionError.type === STEP_SIZE_LIMIT_EXCEEDED) {
      tags.push('response-size-exceeded');
    }

    this.stepLogger?.logError(message, executionError, {
      workflow: { step_id: this.node.stepId, step_execution_id: this.stepExecutionId },
      event: { action: 'step-fail', category: ['workflow', 'step'] },
      tags,
      labels: {
        step_type: stepType,
        connector_type: stepType,
        step_name: stepName,
        step_id: this.node.stepId,
      },
    });
  }
}
