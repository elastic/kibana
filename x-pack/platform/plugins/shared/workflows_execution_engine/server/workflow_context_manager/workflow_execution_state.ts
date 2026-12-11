/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type {
  EsWorkflowExecution,
  EsWorkflowStepExecution,
  SerializedError,
  StackFrame,
  WorkflowStepTokenUsage,
  WorkflowTokenUsage,
} from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import { areParallelBranchesCompatible, getParallelBranchScopes } from './parallel_branch_scope';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { SecretScrubber } from '../secrets/secret_scrubber';
import { SecretScrubbingError } from '../secrets/secret_scrubber';
import { sumTokenUsage } from '../utils';

/** Context for the step that failed during this run; used to build workflow_execution_failed event. */
export interface FailedStepContext {
  stepId: string;
  stepName: string;
  stepExecutionId: string;
}

/**
 * Step-execution metadata held by `WorkflowExecutionState`. Excludes
 * `input` / `output`, which are stored on the executions IO stream.
 */
export type StepExecutionMetadata = Omit<EsWorkflowStepExecution, 'input' | 'output'>;

/**
 * Narrow shape required by `createStep`: `id` is mandatory at creation time;
 * `stepId` is expected but historically allowed to be undefined. `input` /
 * `output` are rejected — payloads are stored by `StepIoService`.
 */
type CreateStepInput = Omit<Partial<EsWorkflowStepExecution>, 'input' | 'output'> &
  Pick<EsWorkflowStepExecution, 'id'>;

/**
 * In-memory step/workflow document store with deferred ES persistence.
 *
 * Owns step metadata (status, scopeStack, error, indices) and the workflow
 * document. Step input and output are stored by `StepIoService`.
 *
 * The dependency direction is: state → workflowExecutionRepository + stepExecutionRepository.
 */
export class WorkflowExecutionState {
  private stepExecutions: Map<string, StepExecutionMetadata> = new Map();
  private workflowExecution: EsWorkflowExecution;
  private workflowDocumentChanges: Partial<EsWorkflowExecution> | undefined = undefined;
  private stepDocumentsChanges: Map<string, Partial<StepExecutionMetadata>> = new Map();

  private lastFailedStepContext: FailedStepContext | undefined = undefined;

  /**
   * Maps step IDs to their execution IDs in chronological order. Enables
   * efficient lookup of all executions for a step that runs multiple times
   * (loops, retries).
   */
  private stepIdExecutionIdIndex = new Map<string, string[]>();

  /** Execution IDs of `data.set` steps in creation order. Avoids scanning every execution. */
  private dataSetExecutionIds = new Set<string>();

  private secretScrubber: SecretScrubber | undefined;

  constructor(
    initialWorkflowExecution: EsWorkflowExecution,
    private workflowExecutionRepository: WorkflowExecutionRepository,
    private stepExecutionRepository: StepExecutionRepository,
    private logger?: Logger
  ) {
    this.workflowExecution = initialWorkflowExecution;
  }

  public setSecretScrubber(secretScrubber?: SecretScrubber): void {
    this.secretScrubber = secretScrubber;
  }

  public getWorkflowExecution(): EsWorkflowExecution {
    return this.workflowExecution;
  }

  public getWorkflowExecutionStatus(): EsWorkflowExecution['status'] {
    return this.workflowExecution.status;
  }

  public getWorkflowExecutionId(): string {
    return this.workflowExecution.id;
  }

  public getWorkflowExecutionScopeStack(): EsWorkflowExecution['scopeStack'] {
    return this.workflowExecution.scopeStack;
  }

  public getWorkflowExecutionStepExecutionIds(): string[] | undefined {
    return this.workflowExecution.stepExecutionIds;
  }

  public getStepExecutionIdsByStepId(stepId: string): ReadonlyArray<string> | undefined {
    return this.stepIdExecutionIdIndex.get(stepId);
  }

  public setLastFailedStepContext(ctx: FailedStepContext): void {
    this.lastFailedStepContext = ctx;
  }

  public getLastFailedStepContext(): FailedStepContext | undefined {
    return this.lastFailedStepContext;
  }

  public updateWorkflowExecution(update: Partial<EsWorkflowExecution>): EsWorkflowExecution {
    const workflowExecution = this.scrubWorkflowUpdate(update);
    this.workflowExecution = {
      ...this.workflowExecution,
      ...workflowExecution,
    };
    this.workflowDocumentChanges = {
      ...(this.workflowDocumentChanges || {}),
      ...workflowExecution,
    };
    return this.workflowExecution;
  }

  /**
   * Removes secret values from workflow execution fields that may carry step-derived text or
   * payloads (`error`, `cancellationReason`, `context.output`). An uncheckable `context.output`
   * throws `SecretScrubbingError`, preventing it from being stored.
   */
  private scrubWorkflowUpdate(update: Partial<EsWorkflowExecution>): Partial<EsWorkflowExecution> {
    if (!this.secretScrubber) {
      return update;
    }
    const { error, cancellationReason, context } = update;
    return {
      ...update,
      ...(error ? { error: this.scrubError(error) } : {}),
      ...(cancellationReason !== undefined
        ? { cancellationReason: this.secretScrubber.scrubText(cancellationReason) }
        : {}),
      ...(context && 'output' in context
        ? { context: { ...context, output: this.secretScrubber.scrub(context.output) } }
        : {}),
    };
  }

  /**
   * A step's `error`, and its `state`, which a step may fill with the error it caught, reach
   * a stored document without passing through step IO. A `state` that cannot be checked throws
   * `SecretScrubbingError`, so the step fails and the state is never stored.
   */
  private scrubStepUpdate(update: Partial<StepExecutionMetadata>): Partial<StepExecutionMetadata> {
    const { error, state } = update;
    return {
      ...update,
      ...(error ? { error: this.scrubError(error) } : {}),
      ...(state && this.secretScrubber ? { state: this.secretScrubber.scrubRecord(state) } : {}),
    };
  }

  /**
   * The error of a step or of the execution, without the secret values of the run. When it cannot
   * be checked, its scrubbed type is kept (falling back to `'Error'`) and its message is replaced
   * by the reason.
   */
  private scrubError(error: SerializedError): SerializedError {
    if (!this.secretScrubber) {
      return error;
    }
    try {
      return this.secretScrubber.scrubError(error);
    } catch (scrubbingError) {
      if (!(scrubbingError instanceof SecretScrubbingError)) {
        throw scrubbingError;
      }
      return {
        type: this.scrubErrorType(error.type),
        message: scrubbingError.message,
      };
    }
  }

  private scrubErrorType(type: string): string {
    try {
      return this.secretScrubber ? this.secretScrubber.scrubText(type) : type;
    } catch (scrubbingError) {
      if (!(scrubbingError instanceof SecretScrubbingError)) {
        throw scrubbingError;
      }
      return 'Error';
    }
  }

  /**
   * Accumulates a step's normalized token usage into the per-execution total.
   */
  public accumulateUsage(usage: WorkflowTokenUsage | undefined): void {
    if (!usage) {
      return;
    }
    const accumulated = sumTokenUsage(this.workflowExecution.usage, usage);
    if (accumulated) {
      this.updateWorkflowExecution({ usage: accumulated });
    }
  }

  /**
   * Appends one step's usage entry to the per-execution list in finish order.
   */
  public recordStepUsage(stepUsage: WorkflowStepTokenUsage): void {
    const stepUsages = [...(this.workflowExecution.stepUsage ?? []), stepUsage];
    this.updateWorkflowExecution({ stepUsage: stepUsages });
  }

  public getAllStepExecutions(): StepExecutionMetadata[] {
    return Array.from(this.stepExecutions.values());
  }

  public getStepExecution(stepExecutionId: string): StepExecutionMetadata | undefined {
    return this.stepExecutions.get(stepExecutionId);
  }

  /**
   * Returns all `data.set` executions in creation order, using a maintained index.
   */
  public getDataSetStepExecutions(): StepExecutionMetadata[] {
    const result: StepExecutionMetadata[] = [];
    for (const id of this.dataSetExecutionIds) {
      const exec = this.stepExecutions.get(id);
      if (exec) result.push(exec);
    }
    return result;
  }

  /** O(1) count of `data.set` executions; lets callers cheaply detect index changes. */
  public getDataSetStepExecutionCount(): number {
    return this.dataSetExecutionIds.size;
  }

  /**
   * Retrieves all executions for a workflow step in chronological order.
   */
  public getStepExecutionsByStepId(stepId: string): StepExecutionMetadata[] {
    const executionIds = this.stepIdExecutionIdIndex.get(stepId);
    if (!executionIds?.length) {
      return [];
    }
    const result: StepExecutionMetadata[] = [];
    for (const executionId of executionIds) {
      const exec = this.stepExecutions.get(executionId);
      if (exec) result.push(exec);
    }
    return result;
  }

  /**
   * Returns the most recent execution of `stepId`. When `stackFrames` are given, executions
   * from a sibling `parallel` branch are skipped so concurrent branches never read each other.
   */
  public getLatestStepExecution(
    stepId: string,
    stackFrames?: readonly StackFrame[]
  ): StepExecutionMetadata | undefined {
    const allExecutions = this.getStepExecutionsByStepId(stepId);
    const readerBranchScopes = stackFrames ? getParallelBranchScopes(stackFrames) : [];
    if (readerBranchScopes.length === 0) {
      return allExecutions.length ? allExecutions[allExecutions.length - 1] : undefined;
    }
    for (let index = allExecutions.length - 1; index >= 0; index--) {
      const execution = allExecutions[index];
      if (
        areParallelBranchesCompatible(
          readerBranchScopes,
          getParallelBranchScopes(execution.scopeStack ?? [])
        )
      ) {
        return execution;
      }
    }
    return undefined;
  }

  // ----- ES persistence primitives -----------------------------------------

  /**
   * Records a step-metadata change. `input` / `output` are not permitted:
   * payloads are stored on the executions IO stream. The compile-time `Omit`
   * already excludes them; this runtime guard catches stray callers that
   * bypass typing via casts.
   */
  public upsertStep(update: Partial<StepExecutionMetadata>): void {
    const step = this.scrubStepUpdate(update);
    if (!step.id) {
      throw new Error('WorkflowExecutionState: Step execution must have an ID to be upserted');
    }
    if ('input' in step || 'output' in step) {
      throw new Error(
        'WorkflowExecutionState: input and output are stored on the executions IO stream, not the step document'
      );
    }

    if (this.stepExecutions.has(step.id)) {
      this.updateStep(step.id, step);
      return;
    }

    this.createStep({ ...step, id: step.id });
  }

  /**
   * Drains pending step-document changes (metadata only). Returns an empty map
   * when nothing is pending.
   */
  public drainPendingStepChanges(): Map<string, Partial<StepExecutionMetadata>> {
    if (!this.stepDocumentsChanges.size) {
      return new Map();
    }
    const drained = this.stepDocumentsChanges;
    this.stepDocumentsChanges = new Map();
    return drained;
  }

  /**
   * Ingests step docs loaded from ES at resume time. Stores metadata only.
   */
  public ingestLoadedStepDocs(steps: ReadonlyArray<StepExecutionMetadata>): void {
    for (const step of steps) {
      this.stepExecutions.set(step.id, step);
    }
    this.buildStepIdExecutionIdIndex();
  }

  public async flushWorkflowDoc(): Promise<void> {
    const changes = this.workflowDocumentChanges;
    this.workflowDocumentChanges = undefined;

    if (changes) {
      const queueConcurrencyStrategy =
        this.workflowExecution.workflowDefinition?.settings?.concurrency?.strategy === 'queue';
      const refreshForQueueDrainAfterTerminal =
        Boolean(this.workflowExecution.concurrencyGroupKey) &&
        queueConcurrencyStrategy &&
        isTerminalStatus(this.workflowExecution.status);

      await this.workflowExecutionRepository.updateWorkflowExecution(
        {
          ...changes,
          id: this.workflowExecution.id,
        },
        refreshForQueueDrainAfterTerminal ? { refresh: 'wait_for' } : {}
      );
    }

    await this.refreshCancelState();
  }

  /**
   * The execution doc can be cancelled outside of this state (cancel API, concurrency manager).
   * Pulls only the cancel fields and merges them in memory without marking the doc dirty, so
   * concurrent in-memory updates are never overwritten by an older persisted snapshot.
   * Best-effort: a failed read is logged and execution continues.
   */
  public async refreshCancelState(): Promise<void> {
    const { id, spaceId } = this.workflowExecution;
    let cancelState: Awaited<
      ReturnType<WorkflowExecutionRepository['getWorkflowExecutionCancelState']>
    >;
    try {
      cancelState = await this.workflowExecutionRepository.getWorkflowExecutionCancelState(
        id,
        spaceId
      );
    } catch (error) {
      this.logger?.warn(
        `Failed to check workflow cancellation status - continuing execution: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return;
    }
    if (!cancelState?.cancelRequested) {
      return;
    }
    this.workflowExecution = {
      ...this.workflowExecution,
      cancelRequested: cancelState.cancelRequested,
      cancelledAt: cancelState.cancelledAt ?? this.workflowExecution.cancelledAt,
      cancelledBy: cancelState.cancelledBy ?? this.workflowExecution.cancelledBy,
    };
  }

  /**
   * Flushes pending step-metadata changes to Elasticsearch in one `bulkUpsert`.
   */
  public async flushStepChanges(): Promise<void> {
    const metadataChanges = this.drainPendingStepChanges();
    if (!metadataChanges.size) {
      return;
    }

    const updates: Array<Partial<EsWorkflowStepExecution>> = [];
    for (const [id, changes] of metadataChanges) {
      updates.push({ ...changes, id });
    }

    try {
      await this.stepExecutionRepository.bulkUpsert(updates);
    } catch (error) {
      this.requeueStepChanges(metadataChanges);
      throw error;
    }
  }

  /**
   * Puts changes from a failed flush back in the pending map. Changes recorded while the
   * write was in flight are newer, so they win over the restored ones.
   */
  private requeueStepChanges(metadataChanges: Map<string, Partial<StepExecutionMetadata>>): void {
    for (const [id, changes] of metadataChanges) {
      this.stepDocumentsChanges.set(id, { ...changes, ...this.stepDocumentsChanges.get(id) });
    }
  }

  /**
   * Flushes the workflow document and step changes. A terminal workflow status
   * is only written after step outputs and errors are durable, so consumers
   * that trust the terminal status never read incomplete step results.
   */
  public async flushWorkflowAndSteps(): Promise<void> {
    if (isTerminalStatus(this.workflowExecution.status)) {
      await this.flushStepChanges();
      await this.flushWorkflowDoc();
      return;
    }
    await Promise.all([this.flushWorkflowDoc(), this.flushStepChanges()]);
  }

  /**
   * Loads step execution documents from ES at resume time. Fetches all fields
   * except `output`. Payloads are read from the executions IO stream by `StepIoService`.
   */
  public async load(): Promise<void> {
    const stepExecutionIds = this.getWorkflowExecutionStepExecutionIds();
    if (!stepExecutionIds) {
      throw new Error(
        'WorkflowExecutionState: Workflow execution must have step execution IDs to be loaded'
      );
    }

    const docs = await this.stepExecutionRepository.getStepExecutionsByIds(
      stepExecutionIds,
      undefined,
      ['output']
    );

    const metadata: StepExecutionMetadata[] = [];
    for (const doc of docs) {
      const { input: _input, output: _output, ...meta } = doc;
      metadata.push(meta as StepExecutionMetadata);
    }

    this.ingestLoadedStepDocs(metadata);
  }

  private createStep(step: CreateStepInput) {
    const { id, stepId } = step;
    let previousExecutionCount = 0;
    if (stepId) {
      let executionIds = this.stepIdExecutionIdIndex.get(stepId);
      previousExecutionCount = executionIds?.length ?? 0;
      if (!executionIds) {
        executionIds = [];
        this.stepIdExecutionIdIndex.set(stepId, executionIds);
      }
      executionIds.push(id);
    }

    const newStep = {
      ...step,
      id,
      scopeStack: step.scopeStack ?? [],
      globalExecutionIndex: this.stepExecutions.size,
      stepExecutionIndex: previousExecutionCount,
      workflowRunId: this.workflowExecution.id,
      workflowId: this.workflowExecution.workflowId,
      ...(this.workflowExecution.workflowUid
        ? { workflowUid: this.workflowExecution.workflowUid }
        : {}),
      spaceId: this.workflowExecution.spaceId,
      isTestRun: Boolean(this.workflowExecution.isTestRun),
      managed: Boolean(this.workflowExecution.managed),
    } as StepExecutionMetadata;
    this.stepExecutions.set(id, newStep);
    if (newStep.stepType === 'data.set') this.dataSetExecutionIds.add(id);
    this.stepDocumentsChanges.set(id, newStep);
    this.updateWorkflowExecution({
      stepExecutionIds: [...(this.workflowExecution.stepExecutionIds || []), id],
    });
  }

  private updateStep(stepId: string, step: Partial<StepExecutionMetadata>) {
    const existingStep = this.stepExecutions.get(stepId);
    if (!existingStep) {
      throw new Error(`WorkflowExecutionState: updateStep called for ${stepId} but no step exists`);
    }
    const updatedStep: StepExecutionMetadata = {
      ...existingStep,
      ...step,
    };
    this.stepExecutions.set(stepId, updatedStep);
    if (updatedStep.stepType === 'data.set') this.dataSetExecutionIds.add(stepId);
    this.stepDocumentsChanges.set(stepId, {
      ...(this.stepDocumentsChanges.get(stepId) || {}),
      ...step,
    });
  }

  private buildStepIdExecutionIdIndex(): void {
    this.stepIdExecutionIdIndex.clear();
    this.dataSetExecutionIds.clear();
    for (const step of this.stepExecutions.values()) {
      if (step.stepType === 'data.set') this.dataSetExecutionIds.add(step.id);
      let idsList = this.stepIdExecutionIdIndex.get(step.stepId);
      if (!idsList) {
        idsList = [];
        this.stepIdExecutionIdIndex.set(step.stepId, idsList);
      }
      idsList.push(step.id);
    }
    for (const [stepId, stepExecutionIds] of this.stepIdExecutionIdIndex.entries()) {
      this.stepIdExecutionIdIndex.set(
        stepId,
        stepExecutionIds.sort((a, b) => {
          const aExecution = this.stepExecutions.get(a);
          const bExecution = this.stepExecutions.get(b);
          return (aExecution?.stepExecutionIndex ?? 0) - (bExecution?.stepExecutionIndex ?? 0);
        })
      );
    }
  }
}
