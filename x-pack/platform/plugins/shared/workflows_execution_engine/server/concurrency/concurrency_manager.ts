/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConcurrencySettings,
  EsWorkflowExecution,
  LiquidSettings,
  WorkflowContext,
} from '@kbn/workflows';
import {
  ConcurrencySlotOccupyingExecutionStatuses,
  DEFAULT_CONCURRENCY_QUEUE_SIZE,
  ExecutionStatus,
} from '@kbn/workflows';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { getExecutionTaskRunAs } from '../service_account_execution';
import { WorkflowTemplatingEngine } from '../templating_engine';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

const queueFullReason = (queueSize: number): string => `Queue full (queue-size: ${queueSize})`;

const droppedReason = (maxConcurrency: number): string =>
  `Dropped due to concurrency limit (max: ${maxConcurrency})`;

const skippedByConcurrency = (cancellationReason: string): Partial<EsWorkflowExecution> => ({
  status: ExecutionStatus.SKIPPED,
  cancelRequested: true,
  cancellationReason,
  cancelledAt: new Date().toISOString(),
  cancelledBy: 'system',
});

/**
 * Manages concurrency control for workflow executions.
 *
 * Scope:
 * - Evaluating concurrency group keys from static strings or template expressions
 * - Enforcing concurrency limits per group
 * - Implementing collision strategies (drop, cancel-in-progress, queue)
 */
export class ConcurrencyManager {
  private readonly workflowTaskManager: WorkflowTaskManager;
  private readonly workflowExecutionRepository: WorkflowExecutionRepository;

  constructor(
    workflowTaskManager: WorkflowTaskManager,
    workflowExecutionRepository: WorkflowExecutionRepository
  ) {
    this.workflowTaskManager = workflowTaskManager;
    this.workflowExecutionRepository = workflowExecutionRepository;
  }

  /**
   * Evaluates a concurrency key from workflow settings and execution context.
   *
   * @param concurrencySettings - The concurrency settings from workflow definition
   * @param context - The workflow execution context for template evaluation
   * @returns The evaluated concurrency group key, or null if key is not set/empty.
   *          If template evaluation fails or returns null/undefined, returns the key as-is
   *          (treating it as a static string, as the user may have intended literal text).
   */
  public evaluateConcurrencyKey(
    concurrencySettings: ConcurrencySettings | undefined,
    context: WorkflowContext,
    liquidSettings?: LiquidSettings
  ): string | null {
    if (!concurrencySettings?.key) {
      return null;
    }

    const keyExpression = concurrencySettings.key.trim();

    try {
      const templatingEngine = new WorkflowTemplatingEngine({ liquidSettings });
      const rendered = templatingEngine.render(keyExpression, context as Record<string, unknown>);

      if (rendered === '') {
        return null;
      }

      return rendered;
    } catch (error) {
      return keyExpression;
    }
  }

  /**
   * Skip fields for a new execution whose `queue` or `drop` group can take no more runs. Admission
   * calls this before writing the execution, so a skipped run needs no refresh: no slot or queue
   * count includes skipped runs.
   */
  public async getOverflowSkip(
    concurrencySettings: ConcurrencySettings,
    concurrencyGroupKey: string,
    spaceId: string
  ): Promise<Partial<EsWorkflowExecution> | undefined> {
    const { strategy } = concurrencySettings;
    if (strategy !== 'queue' && strategy !== 'drop') {
      return undefined;
    }

    const maxConcurrency = concurrencySettings.max ?? 1;
    const slotExecutionIds =
      await this.workflowExecutionRepository.getRunningExecutionsByConcurrencyGroup(
        concurrencyGroupKey,
        spaceId,
        undefined,
        maxConcurrency
      );
    if (slotExecutionIds.length < maxConcurrency) {
      return undefined;
    }

    let reason = droppedReason(maxConcurrency);
    if (strategy === 'queue') {
      const queueSize = concurrencySettings['queue-size'] ?? DEFAULT_CONCURRENCY_QUEUE_SIZE;
      const queuedCount =
        await this.workflowExecutionRepository.countExecutionsByConcurrencyGroupAndStatuses(
          concurrencyGroupKey,
          spaceId,
          [ExecutionStatus.QUEUED]
        );
      if (queuedCount < queueSize) {
        return undefined;
      }
      reason = queueFullReason(queueSize);
    }

    // Search lists a finished run until the next refresh, so confirm the slots with a real-time read.
    const statuses = await this.workflowExecutionRepository.getWorkflowExecutionStatusesByIds(
      slotExecutionIds,
      spaceId
    );
    const occupiedSlots = [...statuses.values()].filter((status) =>
      ConcurrencySlotOccupyingExecutionStatuses.includes(status)
    ).length;
    return occupiedSlots < maxConcurrency ? undefined : skippedByConcurrency(reason);
  }

  /**
   * Checks concurrency limits and applies the collision strategy if needed.
   *
   * For 'cancel-in-progress' strategy:
   * - Queries slot-occupying executions with the same concurrency group key (excludes backlog `queued`)
   * - If limit is exceeded, cancels the oldest execution(s) to make room
   * - Returns true if the new execution can proceed, false otherwise
   *
   * For 'drop' strategy:
   * - Same slot count as cancel-in-progress; if limit exceeded, SKIPPED new execution (false).
   *
   * For `queue`:
   * - If concurrency slots below max → proceed.
   * - Else enqueues newest as `queued` unless queue depth exceeds `queue-size`
   *   (`DEFAULT_CONCURRENCY_QUEUE_SIZE` when omitted), then SKIPPED explicitly.
   *
   * @param concurrencySettings - The concurrency settings from workflow definition
   * @param concurrencyGroupKey - The evaluated concurrency group key
   * @param currentExecutionId - The ID of the current execution to check
   * @param spaceId - The space ID of the execution
   * @returns Promise<boolean> - true if execution can proceed, false otherwise
   */
  public async checkConcurrency(
    concurrencySettings: ConcurrencySettings | undefined,
    concurrencyGroupKey: string | null,
    currentExecutionId: string,
    spaceId: string,
    currentExecution?: Partial<EsWorkflowExecution>
  ): Promise<boolean> {
    // If no concurrency settings or key, allow execution to proceed
    if (!concurrencySettings || !concurrencyGroupKey) {
      return true;
    }

    const strategy = concurrencySettings.strategy;
    const maxConcurrency = concurrencySettings.max ?? 1;

    if (strategy === 'queue') {
      const othersOccupyingSlots =
        await this.workflowExecutionRepository.countExecutionsByConcurrencyGroupAndStatuses(
          concurrencyGroupKey,
          spaceId,
          ConcurrencySlotOccupyingExecutionStatuses,
          currentExecutionId
        );

      if (othersOccupyingSlots < maxConcurrency) {
        return true;
      }

      const queuedCount =
        await this.workflowExecutionRepository.countExecutionsByConcurrencyGroupAndStatuses(
          concurrencyGroupKey,
          spaceId,
          [ExecutionStatus.QUEUED]
        );

      const queueMax = concurrencySettings['queue-size'] ?? DEFAULT_CONCURRENCY_QUEUE_SIZE;

      if (queuedCount >= queueMax) {
        const skip = skippedByConcurrency(queueFullReason(queueMax));
        await this.workflowExecutionRepository.updateWorkflowExecution(
          { id: currentExecutionId, ...skip },
          { refresh: true }
        );
        await publishFinishedWorkflowExecution(currentExecution, {
          id: currentExecutionId,
          spaceId,
          ...skip,
        });
        return false;
      }

      await this.workflowExecutionRepository.updateWorkflowExecution(
        {
          id: currentExecutionId,
          status: ExecutionStatus.QUEUED,
        },
        { refresh: true }
      );
      return false;
    }

    // Slot-occupying execution IDs (excludes concurrency backlog `queued`).
    const runningExecutionIds =
      await this.workflowExecutionRepository.getRunningExecutionsByConcurrencyGroup(
        concurrencyGroupKey,
        spaceId,
        currentExecutionId
      );

    const activeCount = runningExecutionIds.length;

    // If we're within the limit, allow execution to proceed
    if (activeCount < maxConcurrency) {
      return true;
    }

    // Handle 'drop' strategy: mark new execution as SKIPPED if limit is exceeded
    if (strategy === 'drop') {
      const skip = skippedByConcurrency(droppedReason(maxConcurrency));
      await this.workflowExecutionRepository.updateWorkflowExecution(
        { id: currentExecutionId, ...skip },
        { refresh: true }
      );
      await publishFinishedWorkflowExecution(currentExecution, {
        id: currentExecutionId,
        spaceId,
        ...skip,
      });
      return false; // Drop the new execution
    }

    // Handle 'cancel-in-progress' strategy: cancel oldest execution(s) to make room
    if (strategy === 'cancel-in-progress') {
      // Calculate how many executions to cancel
      const executionsToCancel = activeCount - maxConcurrency + 1;

      // Cancel the oldest executions (they're already sorted by createdAt ascending).
      // Leave the status alone. runWorkflow returns before the loop once the document
      // is already cancelled, so the loop would never publish. The slot stays taken
      // until that loop writes cancelled.
      const executionIdsToCancel = runningExecutionIds.slice(0, executionsToCancel);

      const existingById =
        typeof this.workflowExecutionRepository.getWorkflowExecutionsByIds === 'function'
          ? await this.workflowExecutionRepository.getWorkflowExecutionsByIds(
              executionIdsToCancel,
              spaceId,
              {
                sourceIncludes: [
                  'id',
                  'spaceId',
                  'workflowId',
                  'workflowDefinition',
                  'effectiveIdentity',
                  'cancelRequested',
                  'cancelledAt',
                ],
              }
            )
          : new Map<string, EsWorkflowExecution>();

      const cancellationTimestamp = new Date().toISOString();
      const cancellationReason = `Cancelled due to concurrency limit (max: ${maxConcurrency})`;
      const updates = executionIdsToCancel.flatMap((id) => {
        const existing = existingById.get(id);
        // Preserve an existing cancellation timestamp so repeated collisions do not reset
        // the cancellation grace window.
        if (existing?.cancelRequested && existing.cancelledAt) {
          return [];
        }
        return [
          {
            id,
            cancelRequested: true,
            cancellationReason,
            cancelledAt: existing?.cancelledAt ?? cancellationTimestamp,
            cancelledBy: 'system',
          },
        ];
      });
      if (updates.length > 0) {
        await this.workflowExecutionRepository.bulkUpdateWorkflowExecutions(updates);
      }

      // Propagate cancellation to running tasks (can be done in parallel).
      // Never borrow the incoming execution's credentials: bound displaced runs use their own
      // recorded service-account binding, while unbound runs wake their own task or schedule a
      // credential-free cancellation-only resume task.
      await Promise.all(
        executionIdsToCancel.map((id) => {
          const existing = existingById.get(id);
          const displacedRunAs = existing ? getExecutionTaskRunAs(existing) : undefined;
          return this.workflowTaskManager.forceRunIdleTasks(
            id,
            displacedRunAs ? { spaceId, runAs: displacedRunAs } : { spaceId }
          );
        })
      );

      return true; // Execution can proceed after cancelling old ones
    }

    return true;
  }
}
