/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { EsWorkflowStepExecution, SerializedError } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { StepExecutionsDataClient } from './data_access_layer';
import { getStepExecutionsByWorkflowExecution as getStepExecutionsByWorkflowExecutionShared } from './data_access_layer/lib/get_step_executions_by_workflow_execution';

export type StepExecutionField = keyof EsWorkflowStepExecution;

const NON_TERMINAL_STEP_STATUSES = Object.values(ExecutionStatus).filter(
  (status) => !isTerminalStatus(status)
);
const NON_TERMINAL_STEPS_PAGE_SIZE = 1_000;

/**
 * Step documents share the workflow-execution document's concurrent-writer problem: the run's own
 * periodic flush and `markNonTerminalStepsFailed` (cancel / task-recovery paths) can update the
 * same step doc at once. See the matching note in `workflow_execution_repository.ts`.
 */
const UPDATE_RETRY_ON_CONFLICT = 3;

export class StepExecutionRepository {
  constructor(private stepExecutionsDataClient: StepExecutionsDataClient) {}

  /**
   * Searches for step executions by workflow execution ID.
   *
   * @param executionId - The ID of the workflow execution to search for step executions.
   * @returns A promise that resolves to an array of step executions associated with the given execution ID.
   */
  public async searchStepExecutionsByExecutionId(
    executionId: string
  ): Promise<EsWorkflowStepExecution[]> {
    const response = await this.stepExecutionsDataClient.search({
      query: {
        match: { workflowRunId: executionId },
      },
      sort: 'startedAt:desc',
      size: 10000, // TODO: without it, it returns up to 10 results by default. We should improve this.
    });

    return response.hits.hits.map((hit) => hit._source as EsWorkflowStepExecution);
  }

  /**
   * Fetches all step executions for a workflow execution.
   * Uses mget (real-time, O(1)) when stepExecutionIds are available,
   * falls back to search for backward compatibility with older executions.
   */
  public async getStepExecutionsByWorkflowExecution(
    workflowExecutionId: string,
    stepExecutionIds?: string[]
  ): Promise<EsWorkflowStepExecution[]> {
    return getStepExecutionsByWorkflowExecutionShared({
      stepExecutionsDataClient: this.stepExecutionsDataClient,
      workflowExecutionId,
      stepExecutionIds,
    });
  }

  /**
   * Fetches all non-terminal step executions for a workflow execution.
   * Uses mget when stepExecutionIds are available; otherwise queries non-terminal statuses
   * directly with search_after pagination so runs with >10,000 steps do not miss active steps.
   */
  public async getNonTerminalStepExecutionsByWorkflowExecution(
    workflowExecutionId: string,
    stepExecutionIds?: string[],
    options?: { signal?: AbortSignal }
  ): Promise<EsWorkflowStepExecution[]> {
    options?.signal?.throwIfAborted();
    if (stepExecutionIds?.length) {
      const steps = await this.getStepExecutionsByWorkflowExecution(
        workflowExecutionId,
        stepExecutionIds
      );
      return steps.filter((step) => !isTerminalStatus(step.status));
    }

    const nonTerminalSteps: EsWorkflowStepExecution[] = [];
    let searchAfter: estypes.SortResults | undefined;

    while (true) {
      options?.signal?.throwIfAborted();
      const response = await this.stepExecutionsDataClient.search({
        query: {
          bool: {
            filter: [
              { term: { workflowRunId: workflowExecutionId } },
              { terms: { status: NON_TERMINAL_STEP_STATUSES } },
            ],
          },
        },
        sort: [{ id: { order: 'asc' } }],
        size: NON_TERMINAL_STEPS_PAGE_SIZE,
        ...(searchAfter ? { search_after: searchAfter } : {}),
      });

      const hits = response.hits.hits;
      for (const hit of hits) {
        if (hit._source) {
          nonTerminalSteps.push(hit._source);
        }
      }

      const lastSort = hits.length > 0 ? hits[hits.length - 1].sort : undefined;
      if (hits.length < NON_TERMINAL_STEPS_PAGE_SIZE || !lastSort) {
        break;
      }
      searchAfter = lastSort;
    }

    return nonTerminalSteps;
  }

  /*
   * Retrieves step executions by their IDs using mget (O(1) operation).
   * This is real-time (reads from translog) and doesn't require index refresh.
   *
   * Boundary normalisation: ES collapses `undefined` to "missing", but the
   * engine relies on the `null` (FAILED) vs `undefined` (evicted) distinction
   * for `output`. When the caller explicitly asked for `output` via
   * `sourceIncludes` and ES returns the doc without that field, normalise to
   * `null` so downstream code sees `JsonValue | null` instead of having to
   * coerce. Open-projection calls (no `sourceIncludes`) preserve ES's exact
   * shape so existing consumers are not affected.
   *
   * @param stepExecutionIds - The IDs of the step executions to retrieve.
   * @returns A promise that resolves to an array of step executions.
   */
  public async getStepExecutionsByIds(
    stepExecutionIds: string[],
    sourceIncludes?: StepExecutionField[],
    sourceExcludes?: StepExecutionField[]
  ): Promise<EsWorkflowStepExecution[]> {
    const { items } = await this.stepExecutionsDataClient.getByIds(stepExecutionIds, {
      sourceIncludes,
      sourceExcludes,
    });
    const shouldNormalizeOutput = sourceIncludes?.includes('output');
    return items.map(({ document }) => {
      if (shouldNormalizeOutput && document.output === undefined) {
        return { ...document, output: null };
      }
      return document;
    });
  }

  /**
   * Marks non-terminal step executions for a workflow run as FAILED (e.g. after interrupt recovery).
   */
  public async markNonTerminalStepsFailed(
    workflowExecutionId: string,
    error: SerializedError,
    stepExecutionIds?: string[]
  ): Promise<void> {
    const stepExecutions = await this.getStepExecutionsByWorkflowExecution(
      workflowExecutionId,
      stepExecutionIds
    );
    const nonTerminalSteps = stepExecutions.filter((step) => !isTerminalStatus(step.status));

    if (nonTerminalSteps.length === 0) {
      return;
    }

    const finishedAt = new Date().toISOString();
    await this.bulkUpsert(
      nonTerminalSteps.map((step) => ({
        id: step.id,
        status: ExecutionStatus.FAILED,
        error,
        finishedAt,
      }))
    );
  }

  public async bulkUpsert(stepExecutions: Array<Partial<EsWorkflowStepExecution>>): Promise<void> {
    if (stepExecutions.length === 0) {
      return;
    }

    stepExecutions.forEach((stepExecution) => {
      if (!stepExecution.id) {
        throw new Error('Step execution ID is required for upsert');
      }
    });

    const bulkResponse = await this.stepExecutionsDataClient.bulk({
      items: stepExecutions.map((stepExecution) => ({
        operation: 'upsert',
        document: stepExecution as Partial<EsWorkflowStepExecution> & { id: string },
        retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
      })),
      refresh: false, // Performance optimization: documents become searchable after next refresh (~1s)
    });

    if (bulkResponse.errors) {
      const failed = bulkResponse.items
        .filter((item) => item.error)
        .map((item) => ({ id: item.id, error: item.error }));

      throw new Error(
        `Failed to upsert ${failed.length} step executions: ${JSON.stringify(failed)}`
      );
    }
  }
}
