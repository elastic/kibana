/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ConcurrencySettings, EsWorkflowExecution } from '@kbn/workflows';
import {
  ConcurrencySlotOccupyingExecutionStatuses,
  ExecutionStatus,
  NonTerminalExecutionStatuses,
} from '@kbn/workflows';
import type {
  WorkflowExecutionsDataClient,
  WorkflowExecutionSourceProjectionField,
} from './data_access_layer';
import { getBulkUpdaterWriteResult } from './data_access_layer/lib/bulk/bulk_updater_write_result';
import { searchCompleted } from './data_access_layer/lib/read_completeness';
import {
  getResumeContextRevert,
  getResumeInputTake,
  type ResumeResponseRef,
  type RevertResumeContextParams,
  type RevertResumeContextResult,
} from './resume_context_revert';

/**
 * An execution document is written by several independent writers while the run is in flight:
 * the run's own periodic state flush, inline flushes from the execution loop, and out-of-band
 * writers such as the concurrency manager (`cancel-in-progress`), the cancel API and task
 * recovery. Partial-doc updates are last-writer-wins per field, so letting Elasticsearch re-read
 * and re-apply the merge is safe — and necessary, since an unretried 409 surfaces as a
 * `version_conflict_engine_exception` that fails the workflow. `retryTransientEsErrors` does not
 * cover 409, so the retry has to happen server-side.
 */
const UPDATE_RETRY_ON_CONFLICT = 3;

const QUEUED_CONCURRENCY_GROUPS_LIMIT = 10_000;

const isCreateConflict = (error: { type?: string } | undefined): boolean =>
  error?.type === 'version_conflict_engine_exception';

export class WorkflowExecutionRepository {
  constructor(private workflowExecutionsDataClient: WorkflowExecutionsDataClient) {}

  /** Count admissions in request order, including empty buckets, in one search. */
  public async countQuotaUsage(
    buckets: ReadonlyArray<{
      spaceId: string;
      workflowId: string;
      workflowUid?: string;
      key: string;
      start: string;
      resetsAt: string;
      excludeIds?: readonly string[];
    }>
  ): Promise<number[]> {
    if (!buckets.length) {
      return [];
    }
    const windowStarts = buckets.map(({ start }) => start).sort();
    const windowResets = buckets.map(({ resetsAt }) => resetsAt).sort();
    const filters = buckets.map(
      ({ spaceId, workflowId, workflowUid, key, start, resetsAt, excludeIds }) => ({
        bool: {
          filter: [
            { term: { spaceId } },
            { term: { workflowId } },
            ...(workflowUid ? [{ term: { workflowUid } }] : []),
            { term: { quotaKey: key } },
            { range: { createdAt: { gte: start, lt: resetsAt } } },
          ],
          ...(excludeIds?.length && { must_not: [{ terms: { id: [...excludeIds] } }] }),
        },
      })
    );
    const response = await this.workflowExecutionsDataClient.search({
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [
            { terms: { spaceId: [...new Set(buckets.map(({ spaceId }) => spaceId))] } },
            { terms: { workflowId: [...new Set(buckets.map(({ workflowId }) => workflowId))] } },
            { range: { createdAt: { gte: windowStarts[0], lt: windowResets.at(-1) } } },
            { exists: { field: 'quotaKey' } },
          ],
          must_not: [{ term: { status: ExecutionStatus.SKIPPED } }],
        },
      },
      aggs: { usage: { filters: { filters } } },
    });
    const usage = response.aggregations?.usage;
    if (
      !searchCompleted(response) ||
      !usage ||
      !('buckets' in usage) ||
      !Array.isArray(usage.buckets) ||
      usage.buckets.length !== buckets.length
    ) {
      throw new Error('Incomplete trigger quota usage search');
    }
    return usage.buckets.map(({ doc_count }) => doc_count);
  }

  /**
   * Retrieves a workflow execution by its ID from Elasticsearch.
   *
   * Uses direct document GET by _id for O(1) lookup performance instead of search.
   * This is critical for high-frequency operations like cancel polling.
   *
   * @param workflowExecutionId - The ID of the workflow execution to retrieve.
   * @param spaceId - The ID of the space associated with the workflow execution.
   * @returns A promise that resolves to the workflow execution document, or null if not found.
   */
  public async getWorkflowExecutionById(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<EsWorkflowExecution | null> {
    const { items } = await this.workflowExecutionsDataClient.getByIds([workflowExecutionId]);
    const doc = items[0]?.document;

    // Verify spaceId matches for security/multi-tenancy
    if (!doc || doc.spaceId !== spaceId) {
      // Handle 404 - document not found
      return null;
    }

    return doc;
  }

  /**
   * Retrieves several workflow executions by ID in one multi-get, keyed by ID.
   * Executions that are missing or belong to another space are left out of the map.
   * With `sourceIncludes`, only those fields are read and must include `spaceId`.
   */
  public async getWorkflowExecutionsByIds(
    workflowExecutionIds: string[],
    spaceId: string,
    { sourceIncludes }: { sourceIncludes?: WorkflowExecutionSourceProjectionField[] } = {}
  ): Promise<Map<string, EsWorkflowExecution>> {
    const { items } = await this.workflowExecutionsDataClient.getByIds(
      workflowExecutionIds,
      sourceIncludes ? { sourceIncludes } : undefined
    );
    const executionsById = new Map<string, EsWorkflowExecution>();
    for (const { document } of items) {
      if (document.spaceId === spaceId) {
        executionsById.set(document.id, document);
      }
    }
    return executionsById;
  }

  /**
   * Reads only the status of several workflow executions, keyed by ID. Executions that are
   * missing or belong to another space are left out of the map.
   */
  public async getWorkflowExecutionStatusesByIds(
    workflowExecutionIds: string[],
    spaceId: string
  ): Promise<Map<string, ExecutionStatus>> {
    const { items } = await this.workflowExecutionsDataClient.getByIds(workflowExecutionIds, {
      sourceIncludes: ['spaceId', 'status'],
    });
    return new Map(
      items
        .filter(({ document }) => document.spaceId === spaceId)
        .map(({ document }) => [document.id, document.status])
    );
  }

  /**
   * Reads only the cancellation fields of a workflow execution (real-time GET with a source filter).
   * Returns null when the document is missing or belongs to another space.
   */
  public async getWorkflowExecutionCancelState(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<Pick<EsWorkflowExecution, 'cancelRequested' | 'cancelledAt' | 'cancelledBy'> | null> {
    const { items } = await this.workflowExecutionsDataClient.getByIds([workflowExecutionId], {
      sourceIncludes: ['spaceId', 'cancelRequested', 'cancelledAt', 'cancelledBy'],
    });
    const doc = items[0]?.document;
    if (!doc || doc.spaceId !== spaceId) {
      return null;
    }
    const { cancelRequested, cancelledAt, cancelledBy } = doc;
    return { cancelRequested, cancelledAt, cancelledBy };
  }

  public async getWorkflowExecutionWithVersion(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<{
    execution: EsWorkflowExecution;
    seqNo: number;
    primaryTerm: number;
  } | null> {
    const { items } = await this.workflowExecutionsDataClient.getByIds([workflowExecutionId]);
    const item = items[0];
    if (!item || item.document.spaceId !== spaceId) return null;
    if (item.seqNo == null || item.primaryTerm == null) {
      throw new Error(`Missing revision for workflow execution ${workflowExecutionId}.`);
    }
    return { execution: item.document, seqNo: item.seqNo, primaryTerm: item.primaryTerm };
  }

  public async tryUpdateWorkflowExecutionWithVersion(
    update: Partial<EsWorkflowExecution> & { id: string },
    revision: { seqNo: number; primaryTerm: number }
  ): Promise<boolean> {
    const response = await this.workflowExecutionsDataClient.bulk({
      items: [{ operation: 'update', document: update, ...revision }],
      refresh: 'wait_for',
    });
    const item = response.items[0];
    if (!item) throw new Error(`Missing update result for workflow execution ${update.id}.`);
    const error = item.error;
    if (
      error?.type === 'version_conflict_engine_exception' ||
      error?.type === 'document_missing_exception'
    ) {
      return false;
    }
    if (error) throw new Error(`Failed to update workflow execution ${update.id}: ${error.reason}`);
    return true;
  }

  /**
   * Creates a new workflow execution document in Elasticsearch.
   *
   * @param workflowExecution - A partial object representing the workflow execution to be created.
   * @param options - Optional settings for the create operation.
   * @param options.refresh - Whether to refresh the index after writing. Use 'wait_for' when
   *                          immediate searchability is required (e.g., for deduplication checks).
   *                          Defaults to false for better performance.
   * @returns A promise that resolves when the workflow execution has been indexed.
   */
  public async createWorkflowExecution(
    workflowExecution: Partial<EsWorkflowExecution>,
    options: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<void> {
    if (!workflowExecution.id) {
      throw new Error('Workflow execution ID is required for creation');
    }

    const response = await this.workflowExecutionsDataClient.bulk({
      items: [
        {
          operation: 'create',
          document: workflowExecution as Partial<EsWorkflowExecution> & { id: string },
        },
      ],
      refresh: options.refresh ?? false,
    });

    // bulk() treats item-level errors as partial failures and never throws.
    // For a single-document create, any error must propagate so callers don't
    // silently proceed after a failed write (e.g. version conflict on duplicate ID).
    const itemError = response.items[0]?.error;
    if (!itemError) {
      return;
    }
    if (isCreateConflict(itemError)) {
      const persistedIds = await this.getAlreadyPersistedIds([workflowExecution]);
      if (persistedIds.has(workflowExecution.id)) {
        await this.refreshAfterRecoveredCreate(options.refresh);
        return;
      }
    }
    throw new Error(
      `Failed to create workflow execution ${workflowExecution.id}: ${
        itemError.reason ?? JSON.stringify(itemError)
      }`
    );
  }

  /**
   * A transient error (e.g. a client timeout) can hide a create that Elasticsearch already
   * persisted, so the retried `create` fails with a version conflict. Execution IDs are freshly
   * generated UUIDs, so a stored document with the same ID, space and workflow is that earlier
   * attempt of the same create.
   */
  private async getAlreadyPersistedIds(
    executions: Array<Partial<EsWorkflowExecution>>
  ): Promise<Set<string>> {
    const ids = executions.flatMap(({ id }) => (id ? [id] : []));
    const { items } = await this.workflowExecutionsDataClient.getByIds(ids, {
      sourceIncludes: ['spaceId', 'workflowId'],
    });
    const storedById = new Map(items.map(({ document }) => [document.id, document]));
    return new Set(
      executions.flatMap(({ id, spaceId, workflowId }) => {
        const stored = id ? storedById.get(id) : undefined;
        return stored && stored.spaceId === spaceId && stored.workflowId === workflowId
          ? [stored.id]
          : [];
      })
    );
  }

  /**
   * A conflicted create item made no write in this request, so the request's `refresh` option
   * does not cover the document persisted by the earlier attempt; refresh explicitly when the
   * caller asked for it.
   */
  private async refreshAfterRecoveredCreate(
    refresh: boolean | 'wait_for' | undefined
  ): Promise<void> {
    if (refresh === true || refresh === 'wait_for') {
      await this.workflowExecutionsDataClient.refresh();
    }
  }

  /** Removes a searchable execution rejected before any task or step was started. */
  public async discardUnstartedExecution(id: string, spaceId: string): Promise<void> {
    const response = await this.workflowExecutionsDataClient.deleteByQuery({
      query: { bool: { filter: [{ ids: { values: [id] } }, { term: { spaceId } }] } },
      refresh: true,
    });
    if (response.failures?.length || response.timed_out) {
      throw new Error(`Failed to discard unstarted workflow execution ${id}.`);
    }
  }

  /**
   * Bulk creates multiple workflow execution documents in a single Elasticsearch request.
   * Per-doc errors are reported per item in input order instead of throwing.
   *
   * @param executions - Array of partial workflow execution objects. Each must include the `id` property.
   * @param options.refresh - Same semantics as `createWorkflowExecution`.
   * @throws {Error} If any execution ID is missing.
   * @returns Per-item results in the same order as `executions`.
   */
  public async bulkCreateWorkflowExecutions(
    executions: Array<Partial<EsWorkflowExecution>>,
    options: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<Array<{ id: string } | { id: string; error: string }>> {
    if (executions.length === 0) {
      return [];
    }

    executions.forEach((execution) => {
      if (!execution.id) {
        throw new Error('Workflow execution ID is required for bulk create');
      }
    });

    const bulkResponse = await this.workflowExecutionsDataClient.bulk({
      items: executions.map((execution) => ({
        operation: 'create',
        document: execution as Partial<EsWorkflowExecution> & { id: string },
      })),
      refresh: options.refresh,
    });

    const conflicting = executions.filter((_, idx) =>
      isCreateConflict(bulkResponse.items[idx]?.error)
    );
    const persistedIds =
      conflicting.length > 0 ? await this.getAlreadyPersistedIds(conflicting) : new Set<string>();
    if (persistedIds.size > 0) {
      await this.refreshAfterRecoveredCreate(options.refresh);
    }

    return bulkResponse.items.map((item, idx: number) => {
      const id = executions[idx].id as string;
      if (item.error && !persistedIds.has(id)) {
        return { id, error: item.error.reason ?? JSON.stringify(item.error) };
      }
      return { id };
    });
  }

  /**
   * Partially updates an existing workflow execution in Elasticsearch.
   *
   * This method requires the `id` property to be present in the `workflowExecution` object.
   * If the `id` is missing, an error is thrown.
   * The update operation is performed using the Elasticsearch client with refresh: false for better performance.
   * The document will be searchable after the next index refresh (typically within 1 second).
   *
   * @param workflowExecution - A partial object representing the workflow execution to update. Must include the `id` property.
   * @throws {Error} If the `id` property is not provided in the `workflowExecution` object.
   * @returns A promise that resolves when the update operation is complete.
   */
  public async updateWorkflowExecution(
    workflowExecution: Partial<EsWorkflowExecution>,
    options: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<void> {
    if (!workflowExecution.id) {
      throw new Error('Workflow execution ID is required for update');
    }

    const response = await this.workflowExecutionsDataClient.bulk({
      items: [
        {
          operation: 'update',
          document: workflowExecution as Partial<EsWorkflowExecution> & { id: string },
          retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
        },
      ],
      refresh: options.refresh ?? false,
    });

    // bulk() treats item-level errors as partial failures and never throws.
    // For a single-document update, any error must propagate so callers don't
    // silently proceed after a failed write (e.g. doc-not-found, version conflict).
    const itemError = response.items[0]?.error;
    if (itemError) {
      throw new Error(
        `Failed to update workflow execution ${workflowExecution.id}: ${
          itemError.reason ?? JSON.stringify(itemError)
        }`
      );
    }
  }

  /**
   * Bulk updates multiple workflow executions in a single Elasticsearch request.
   * This is more efficient than individual updates, especially when cancelling multiple executions.
   *
   * @param updates - Array of partial workflow execution objects. Each must include the `id` property.
   * @param options.refresh - Defaults to `true`, so the updates are searchable when this resolves.
   * @throws {Error} If any execution ID is missing or if the bulk operation has errors.
   * @returns A promise that resolves when all updates are complete.
   */
  public async bulkUpdateWorkflowExecutions(
    updates: Array<Partial<EsWorkflowExecution>>,
    { refresh = true }: { refresh?: boolean } = {}
  ): Promise<void> {
    if (updates.length === 0) {
      return;
    }

    updates.forEach((update) => {
      if (!update.id) {
        throw new Error('Workflow execution ID is required for bulk update');
      }
    });

    const response = await this.workflowExecutionsDataClient.bulk({
      items: updates.map((update) => ({
        operation: 'update',
        document: update as Partial<EsWorkflowExecution> & { id: string },
        retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
      })),
      refresh,
    });
    if (response.errors) {
      const errorCount = response.items.filter((item) => item.error).length;
      throw new Error(
        `Bulk update failed for ${errorCount} of ${updates.length} workflow executions`
      );
    }
  }

  /**
   * Generic method to search workflow executions with a custom query.
   *
   * @param query - The Elasticsearch query object.
   * @param size - Optional maximum number of results to return (default: 10).
   * @returns A promise that resolves to the list of search hits.
   */
  public async searchWorkflowExecutions(query: Record<string, unknown>, size: number = 10) {
    const response = await this.workflowExecutionsDataClient.search({
      query: query as estypes.QueryDslQueryContainer,
      size,
    });

    return response.hits.hits;
  }

  /**
   * Checks if there are any running (non-terminal) workflow executions for a workflow ID.
   *
   * Optimized query using:
   * - filter context (no scoring) instead of must (faster)
   * - direct status match instead of must_not exclusion (more efficient)
   * - terminate_after: 1 to stop scanning after finding one match
   * - size: 0 to avoid fetching document source
   * - _source: false to avoid fetching any document content
   *
   * @param workflowId - The ID of the workflow.
   * @param spaceId - The ID of the space associated with the workflow execution.
   * @param triggeredBy - Optional filter for the trigger type (e.g., 'scheduled').
   * @returns A promise that resolves to true if there's a running execution, false otherwise.
   */
  public async hasRunningExecution(
    workflowId: string,
    spaceId: string,
    triggeredBy?: string
  ): Promise<boolean> {
    const filterClauses: Array<Record<string, unknown>> = [
      { term: { workflowId } },
      { term: { spaceId } },
      // Direct match on in-progress statuses is faster than must_not on terminal statuses
      {
        terms: {
          status: NonTerminalExecutionStatuses,
        },
      },
    ];

    if (triggeredBy) {
      filterClauses.push({ term: { triggeredBy } });
    }

    const response = await this.workflowExecutionsDataClient.search({
      size: 0, // Don't need the document, just checking existence
      terminate_after: 1, // Stop after finding 1 match
      track_total_hits: true,
      _source: false, // Don't fetch document content, only check existence
      query: {
        bool: {
          filter: filterClauses, // Filter context = no scoring = faster
        },
      },
    });

    const total = response.hits.total;
    if (total === undefined) {
      return false;
    }
    return typeof total === 'number' ? total > 0 : total.value > 0;
  }

  /**
   * Retrieves running (non-terminal) workflow executions by workflow ID.
   *
   * Uses the same optimized query structure as hasRunningExecution() but returns the actual hits.
   *
   * @param workflowId - The ID of the workflow.
   * @param spaceId - The ID of the space associated with the workflow execution.
   * @param triggeredBy - Optional filter for the trigger type (e.g., 'scheduled').
   * @returns A promise that resolves to the list of search hits for running executions.
   */
  public async getRunningExecutionsByWorkflowId(
    workflowId: string,
    spaceId: string,
    triggeredBy?: string
  ) {
    const filterClauses: Array<Record<string, unknown>> = [
      { term: { workflowId } },
      { term: { spaceId } },
      // Direct match on in-progress statuses is faster than must_not on terminal statuses
      {
        terms: {
          status: NonTerminalExecutionStatuses,
        },
      },
    ];

    if (triggeredBy) {
      filterClauses.push({ term: { triggeredBy } });
    }

    const response = await this.workflowExecutionsDataClient.search({
      size: 1,
      terminate_after: 1, // Stop after finding 1 match
      query: {
        bool: {
          filter: filterClauses, // Filter context = no scoring = faster
        },
      },
    });

    return response.hits.hits;
  }

  /**
   * Retrieves concurrency-slot IDs by concurrency group key (excludes persisted `queued` backlog).
   * Cancel-in-progress and drop strategies only consider executions that occupy a concurrency slot.
   *
   * Only returns execution IDs (not full documents) for efficiency, as we only need IDs for cancellation.
   * Results are sorted by createdAt ascending (oldest first).
   *
   * @param concurrencyGroupKey - The concurrency group key to filter by.
   * @param spaceId - The ID of the space associated with the workflow execution.
   * @param excludeExecutionId - Optional execution ID to exclude from results (e.g., current execution).
   * @param size - Optional limit on the number of results to return. Defaults to 5000.
   * @returns A promise that resolves to an array of execution IDs sorted by createdAt (oldest first).
   */
  public async getRunningExecutionsByConcurrencyGroup(
    concurrencyGroupKey: string,
    spaceId: string,
    excludeExecutionId?: string,
    size: number = 5000
  ): Promise<string[]> {
    const filterClauses: Array<Record<string, unknown>> = [
      { term: { concurrencyGroupKey } },
      { term: { spaceId } },
      // Direct match on in-progress statuses is faster than must_not on terminal statuses
      {
        terms: {
          status: ConcurrencySlotOccupyingExecutionStatuses,
        },
      },
    ];

    // Add exclusion as a nested bool query in filter context.
    // We nest must_not inside a bool query within the filter array (rather than using
    // a top-level must_not) to keep all clauses in the same filter context for consistency
    // and optimal performance. The nested must_not is still in filter context (no scoring).
    if (excludeExecutionId) {
      filterClauses.push({
        bool: {
          must_not: [{ term: { id: excludeExecutionId } }],
        },
      });
    }

    const response = await this.workflowExecutionsDataClient.search({
      query: {
        bool: {
          filter: filterClauses, // Filter context = no scoring = faster
        },
      },
      _source: ['id'], // Only fetch ID field for efficiency
      sort: [
        { createdAt: { order: 'asc' } },
        { id: { order: 'asc' } }, // Tie-break for determinism when createdAt collides; not chronological order
      ],
      size: Math.min(size, 10000), // Cap at ES default max_result_window for validation
    });

    return response.hits.hits
      .map((hit) => (hit._source as Pick<EsWorkflowExecution, 'id'> | undefined)?.id ?? hit._id)
      .filter((id): id is string => id !== undefined);
  }

  /**
   * Counts workflow executions in a concurrency group constrained to explicit statuses (filter context).
   */
  public async countExecutionsByConcurrencyGroupAndStatuses(
    concurrencyGroupKey: string,
    spaceId: string,
    statuses: readonly ExecutionStatus[],
    excludeExecutionId?: string
  ): Promise<number> {
    const filterClauses: Array<Record<string, unknown>> = [
      { term: { concurrencyGroupKey } },
      { term: { spaceId } },
      { terms: { status: statuses } },
    ];
    if (excludeExecutionId) {
      filterClauses.push({
        bool: {
          must_not: [{ term: { id: excludeExecutionId } }],
        },
      });
    }

    const response = await this.workflowExecutionsDataClient.count({
      query: {
        bool: {
          filter: filterClauses,
        },
      },
    });

    return response.count;
  }

  /**
   * Oldest queued execution id for FIFO promotion (FIFO by createdAt ascending).
   */
  public async getOldestQueuedExecutionIdByConcurrencyGroup(
    concurrencyGroupKey: string,
    spaceId: string,
    excludeExecutionIds: string[] = []
  ): Promise<string | null> {
    const response = await this.workflowExecutionsDataClient.search({
      size: 1,
      query: {
        bool: {
          filter: [
            { term: { concurrencyGroupKey } },
            { term: { spaceId } },
            { term: { status: ExecutionStatus.QUEUED } },
          ],
          ...(excludeExecutionIds.length > 0
            ? { must_not: [{ terms: { id: excludeExecutionIds } }] }
            : {}),
        },
      },
      _source: ['id'],
      sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
    });
    const hit = response.hits.hits[0];
    const id = (hit?._source as Pick<EsWorkflowExecution, 'id'> | undefined)?.id ?? hit?._id;
    return typeof id === 'string' ? id : null;
  }

  /**
   * Concurrency groups with queued executions, each with the concurrency settings of its oldest
   * queued execution.
   */
  public async getQueuedConcurrencyGroups(): Promise<
    Array<{
      spaceId: string;
      concurrencyGroupKey: string;
      concurrencySettings: ConcurrencySettings;
    }>
  > {
    const response = await this.workflowExecutionsDataClient.search({
      size: 0,
      query: { bool: { filter: [{ term: { status: ExecutionStatus.QUEUED } }] } },
      aggs: {
        groups: {
          multi_terms: {
            terms: [{ field: 'spaceId' }, { field: 'concurrencyGroupKey' }],
            size: QUEUED_CONCURRENCY_GROUPS_LIMIT,
          },
          aggs: {
            oldest: {
              top_hits: {
                size: 1,
                sort: [{ createdAt: { order: 'asc' } }],
                _source: [
                  'spaceId',
                  'concurrencyGroupKey',
                  'workflowDefinition.settings.concurrency',
                ],
              },
            },
          },
        },
      },
    });

    const groups = response.aggregations?.groups as
      | estypes.AggregationsMultiTermsAggregate
      | undefined;
    const buckets = Array.isArray(groups?.buckets) ? groups.buckets : [];
    return buckets.flatMap((bucket) => {
      const { hits } = bucket.oldest as estypes.AggregationsTopHitsAggregate;
      const oldest = hits.hits[0]?._source as Partial<EsWorkflowExecution> | undefined;
      const concurrencySettings = oldest?.workflowDefinition?.settings?.concurrency;
      if (!oldest?.spaceId || !oldest.concurrencyGroupKey || !concurrencySettings) {
        return [];
      }
      return [
        {
          spaceId: oldest.spaceId,
          concurrencyGroupKey: oldest.concurrencyGroupKey,
          concurrencySettings,
        },
      ];
    });
  }

  /**
   * CAS: promotes `queued` → `pending` only when the document still carries `queued` status.
   * Uses a bulk updater (read-modify-write with OCC) so concurrent drain iterations cannot
   * both promote the same execution (which would allow a concurrency group to exceed maxConcurrency).
   */
  public async tryCasPromoteQueuedWorkflowExecutionToPending(params: {
    workflowExecutionId: string;
    spaceId: string;
    refresh?: true | 'wait_for';
  }): Promise<boolean> {
    const { items } = await this.workflowExecutionsDataClient.bulk({
      refresh: params.refresh ?? 'wait_for',
      items: [
        {
          operation: 'update',
          documentId: params.workflowExecutionId,
          sourceFields: ['status', 'spaceId'] as const,
          retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
          updater: (current) => {
            if (current.status === ExecutionStatus.QUEUED && current.spaceId === params.spaceId) {
              return { status: ExecutionStatus.PENDING };
            }
            return 'noop';
          },
        },
      ],
    });

    const writeResult = getBulkUpdaterWriteResult(items[0]);
    if (writeResult === 'conflict') {
      // The CAS never landed; throwing avoids reading this as another drain iteration winning.
      throw new Error(
        `Version conflict promoting queued workflow execution ${params.workflowExecutionId} to pending`
      );
    }
    return writeResult === 'updated';
  }

  /**
   * CAS: takes back the resume response a request wrote into the context, restoring the values it
   * replaced, but only while the response is still there and no runner has picked it up.
   */
  public async tryRevertResumeContext(
    params: RevertResumeContextParams
  ): Promise<RevertResumeContextResult> {
    // Set by the updater, which re-runs after a version conflict; the last run decides. An object,
    // because TypeScript would narrow a `let` assigned in a callback to its initial value.
    const outcome: { skip?: RevertResumeContextResult } = {};
    const { items } = await this.workflowExecutionsDataClient.bulk({
      refresh: false,
      items: [
        {
          operation: 'update',
          documentId: params.workflowExecutionId,
          sourceFields: ['spaceId', 'status', 'context'] as const,
          retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
          updater: (current) => {
            const revert = getResumeContextRevert(current, params);
            if ('skip' in revert) {
              outcome.skip = revert.skip;
              return 'noop';
            }
            outcome.skip = undefined;
            return { context: revert.context };
          },
        },
      ],
    });

    const writeResult = getBulkUpdaterWriteResult(items[0]);
    if (writeResult === 'updated') return 'reverted';
    if (writeResult === 'noop') return outcome.skip ?? 'not_pending';
    return writeResult;
  }

  /**
   * CAS: marks a stored resume response as taken by the runner about to apply it. Returns false when
   * the response is no longer stored (taken back or replaced), in which case it must not be applied.
   */
  public async tryTakeResumeInput(ref: ResumeResponseRef): Promise<boolean> {
    // Set by the updater, which re-runs after a version conflict; the last run decides.
    const outcome: { taken?: boolean } = {};
    const { items } = await this.workflowExecutionsDataClient.bulk({
      refresh: false,
      items: [
        {
          operation: 'update',
          documentId: ref.workflowExecutionId,
          sourceFields: ['spaceId', 'context'] as const,
          retryOnConflict: UPDATE_RETRY_ON_CONFLICT,
          updater: (current) => {
            const take = getResumeInputTake(current, ref);
            outcome.taken = take.outcome === 'taken';
            return take.context ? { context: take.context } : 'noop';
          },
        },
      ],
    });

    const writeResult = getBulkUpdaterWriteResult(items[0]);
    if (writeResult === 'conflict') {
      // Unknown whether the mark landed; failing lets the task retry with a fresh read.
      throw new Error(
        `Version conflict taking the resume input of workflow execution ${ref.workflowExecutionId}`
      );
    }
    return writeResult === 'updated' || (writeResult === 'noop' && outcome.taken === true);
  }

  /**
   * One page of non-terminal workflow execution IDs for a workflow in a space, using
   * search_after on the executions index (no point-in-time). Callers page by passing
   * nextSearchAfter from the previous response. Under concurrent index changes, pagination
   * is not a strict snapshot (possible duplicates or gaps across pages).
   */
  public async findNonTerminalExecutionIdsByWorkflowIdPage({
    spaceId,
    workflowId,
    size,
    searchAfter,
  }: {
    spaceId: string;
    workflowId: string;
    size: number;
    searchAfter?: estypes.SortResults;
  }): Promise<{
    results: string[];
    total: number;
    nextSearchAfter?: estypes.SortResults;
  }> {
    const filterClauses: Array<Record<string, unknown>> = [
      { term: { workflowId } },
      { term: { spaceId } },
      {
        terms: {
          status: NonTerminalExecutionStatuses,
        },
      },
    ];

    const pageSize = Math.min(size, 10000); // Cap at ES default max_result_window

    const response = await this.workflowExecutionsDataClient.search({
      query: {
        bool: {
          filter: filterClauses,
        },
      },
      _source: ['id'],
      sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
      size: pageSize,
      track_total_hits: true,
      ...(searchAfter?.length ? { search_after: searchAfter } : {}),
    });

    const hits = response.hits.hits;
    const results = hits
      .map((hit) => (hit._source as Pick<EsWorkflowExecution, 'id'> | undefined)?.id ?? hit._id)
      .filter((id): id is string => id !== undefined);

    const rawTotal = response.hits.total;
    const total = typeof rawTotal === 'number' ? rawTotal : (rawTotal?.value ?? 0);

    let nextSearchAfter: estypes.SortResults | undefined;
    if (results.length === pageSize && hits.length > 0) {
      const lastSort = hits[hits.length - 1]?.sort;
      if (lastSort) {
        nextSearchAfter = lastSort;
      }
    }

    return { results, total, nextSearchAfter };
  }
}
