/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows';
import type {
  EsWorkflowStepExecution,
  WorkflowExecutionDto,
  WorkflowExecutionListDto,
} from '@kbn/workflows';
import { executionIoId } from '@kbn/workflows/server';
import type { ChildWorkflowExecutionItem } from '@kbn/workflows/types/v1';
import type {
  GetStepExecutionsByIdsOptions,
  LogSearchResult,
} from '@kbn/workflows-execution-engine/server';
import { bulkUpdaterItem, getBulkUpdaterWriteResult } from '@kbn/workflows-execution-engine/server';
import type {
  ExecutionLogsParams,
  StepLogsParams,
} from '@kbn/workflows-execution-engine/server/workflow_event_logger/types';

import {
  createMarkStepAsRespondedUpdater,
  createReleaseHitlStepClaimUpdater,
  getStrippedHitlToken,
  type HitlStepClaim,
  MARK_STEP_AS_RESPONDED_SOURCE_FIELDS,
  type MarkStepAsRespondedCurrent,
} from './mark_step_as_responded_updater';
import type { WorkflowExecutionQueryDeps } from './types';
import { WORKFLOWS_INDEX } from '../../common';
import { buildTimeRangeFilter } from '../api/lib/build_time_range_filter';
import {
  buildManagedWorkflowExecutionsFilter,
  buildUnmanagedWorkflowExecutionsFilter,
  buildWorkflowDocumentFilter,
  buildWorkflowExecutionsSpaceFilter,
} from '../api/lib/build_workflow_executions_search_query';
import { isIndexNotFoundError } from '../api/lib/es_error_helpers';
import { getChildWorkflowExecutions } from '../api/lib/get_child_workflow_executions';
import {
  getExecutionStepExecutions,
  type GetExecutionStepExecutionsResult,
} from '../api/lib/get_execution_step_executions';
import { getWorkflowExecution } from '../api/lib/get_workflow_execution';
import { hydrateExecutionIo } from '../api/lib/hydrate_execution_io';
import {
  searchStepExecutions,
  type StepExecutionListResult,
} from '../api/lib/search_step_executions';
import { searchWorkflowExecutions } from '../api/lib/search_workflow_executions';
import type {
  GetExecutionStepExecutionsParams,
  GetStepExecutionByStepIdParams,
  GetStepExecutionParams,
  SearchStepExecutionsParams,
} from '../api/workflows_management_api';
import type {
  SearchExecutionsViewParams,
  SearchWorkflowExecutionsParams,
} from '../api/workflows_management_service';

const DEFAULT_PAGE_SIZE = 100;

/** Step payloads live on the IO stream, never on the step document. */
const STEP_PAYLOAD_SOURCE_EXCLUDES: NonNullable<GetStepExecutionsByIdsOptions['sourceExcludes']> = [
  'input',
  'output',
];

/** Max completed steps fetched when resolving predecessor reasoning from output documents. */
const PREDECESSOR_REASONING_MAX_HITS = 1000;

/**
 * Ids per step `_mget`, and hits per page of a step search. Keeps the data stream client's search
 * fallback for ids its `_mget` misses within the result window.
 */
const STEP_EXECUTIONS_BATCH_SIZE = 1000;

const byStartedAtDesc = (a: EsWorkflowStepExecution, b: EsWorkflowStepExecution) =>
  b.startedAt.localeCompare(a.startedAt);

const PROCESSED_WAIT_FOR_INPUT_SHOULD: estypes.QueryDslQueryContainer[] = [
  { exists: { field: 'finishedAt' } },
  { exists: { field: 'hitl.respondedAt' } },
];

/**
 * Filters applied to processed wait-for-input step executions. Multi-value
 * fields are OR'd within a field and AND'd across fields; `q` is a
 * case-insensitive prefix search over responder, workflow id, and step id.
 */
export interface ProcessedWaitForInputFilters {
  q?: string;
  channel?: string[];
  workflowId?: string[];
  respondedBy?: string[];
  sortOrder?: 'asc' | 'desc';
}

interface WaitForInputListOptions {
  accessControlFilter?: estypes.QueryDslQueryContainer;
  page?: number;
  perPage?: number;
  includeReasoning?: boolean;
}

/**
 * Result of the cross-workflow `waitForInput` listings. `reasoningByStepId`
 * contains any `reasoning` object from the output document of the step that
 * immediately preceded each wait step.
 *
 * `deletedWorkflowIds` lists the parent workflow ids in `results` that no
 * longer resolve to an alive workflow (soft-deleted, or hard-deleted and
 * thus absent). The pending listing filters these out entirely, so the set
 * is only ever populated by the processed/audit listing — which retains the
 * rows so the audit trail survives workflow deletion. Empty when the
 * alive-workflow lookup failed and deletion cannot be attributed reliably.
 */
export interface WaitForInputListResult {
  results: EsWorkflowStepExecution[];
  total: number;
  reasoningByStepId: Map<string, Record<string, unknown>>;
  deletedWorkflowIds: Set<string>;
}

/** Facet buckets for processed wait-for-input step executions. */
export interface ProcessedWaitForInputFacets {
  channel: Array<{ value: string; count: number }>;
  respondedBy: Array<{ value: string; count: number }>;
}

interface ProcessedWaitForInputFacetAggs {
  channel: estypes.AggregationsStringTermsAggregate;
  respondedBy: estypes.AggregationsStringTermsAggregate;
}

/** A workflow execution's status, read without its definition, context or steps. */
export interface WorkflowExecutionStatusItem {
  id: string;
  workflowId: string;
  status: ExecutionStatus;
}

export interface WorkflowExecutionStatusCountsParams {
  workflowIds: string[];
  startedAfter?: string;
  startedBefore?: string;
  executionIds?: string[];
  accessControlFilter?: estypes.QueryDslQueryContainer;
}

export type WorkflowExecutionStatusCounts = Record<
  string,
  Partial<Record<ExecutionStatus, number>>
>;

export interface DescendantExecutionStatusCountsParams {
  executionIds: string[];
  statuses?: ExecutionStatus[];
  accessControlFilter?: estypes.QueryDslQueryContainer;
}

interface DescendantStatusCountsAggs {
  byAncestor: StatusCountsAggs['byWorkflow'];
}

interface StatusCountsAggs {
  byWorkflow: estypes.AggregationsMultiBucketAggregateBase<
    estypes.AggregationsStringTermsBucketKeys & {
      byStatus: estypes.AggregationsMultiBucketAggregateBase<estypes.AggregationsStringTermsBucketKeys>;
    }
  >;
}

export class WorkflowExecutionQueryService {
  constructor(private readonly deps: WorkflowExecutionQueryDeps) {}

  async getWorkflowExecution(
    executionId: string,
    spaceId: string,
    options?: { includeInput?: boolean; includeOutput?: boolean; omitStepExecutions?: boolean }
  ): Promise<WorkflowExecutionDto | null> {
    return getWorkflowExecution({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      executionsIoDataClient: this.deps.executionsIoDataClient,
      logger: this.deps.logger,
      workflowExecutionId: executionId,
      spaceId,
      includeInput: options?.includeInput,
      includeOutput: options?.includeOutput,
      omitStepExecutions: options?.omitStepExecutions,
    });
  }

  /** The status of each execution found in the space; missing ids are left out of the result. */
  async getWorkflowExecutionStatuses(
    executionIds: string[],
    spaceId: string
  ): Promise<WorkflowExecutionStatusItem[]> {
    const ids = [...new Set(executionIds)];
    if (ids.length === 0) {
      return [];
    }
    const { items } = await this.deps.workflowExecutionsDataClient.getByIds(ids, {
      sourceIncludes: ['spaceId', 'workflowId', 'status'],
    });
    return items
      .map(({ document }) => document)
      .filter((execution) => execution.spaceId === spaceId)
      .map(({ id, workflowId, status }) => ({ id, workflowId, status }));
  }

  async getChildWorkflowExecutions(
    parentExecutionId: string,
    spaceId: string
  ): Promise<ChildWorkflowExecutionItem[]> {
    return getChildWorkflowExecutions({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      parentExecutionId,
      spaceId,
    });
  }

  async getExecutionStepExecutions(
    params: GetExecutionStepExecutionsParams,
    spaceId: string
  ): Promise<GetExecutionStepExecutionsResult> {
    return getExecutionStepExecutions({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      logger: this.deps.logger,
      workflowExecutionId: params.executionId,
      spaceId,
      page: params.page,
      size: params.size,
    });
  }

  async getWorkflowExecutions(
    params: SearchWorkflowExecutionsParams,
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    const documentFilter = buildWorkflowDocumentFilter(params);
    const must: estypes.QueryDslQueryContainer[] = [
      ...(documentFilter ? [documentFilter] : []),
      buildWorkflowExecutionsSpaceFilter(spaceId),
      ...(params.accessControlFilter ? [params.accessControlFilter] : []),
      ...(params.excludeManagedExecutions ? [buildUnmanagedWorkflowExecutionsFilter()] : []),
    ];

    if (params.statuses) {
      must.push({ terms: { status: params.statuses } });
    }
    if (params.executionTypes && params.executionTypes?.length === 1) {
      const isTestRun = params.executionTypes[0] === ExecutionType.TEST;

      if (isTestRun) {
        must.push({ term: { isTestRun } });
      } else {
        must.push({
          bool: {
            should: [
              { term: { isTestRun: false } },
              { bool: { must_not: { exists: { field: 'isTestRun' } } } },
            ],
            minimum_should_match: 1,
          },
        });
      }
    }
    if (params.executedBy && params.executedBy.length > 0) {
      must.push({ terms: { executedBy: params.executedBy } });
    }

    const runName = params.runName?.trim();
    if (runName) {
      must.push({
        wildcard: {
          runName: { value: `*${runName.replace(/[\\*?]/g, '\\$&')}*`, case_insensitive: true },
        },
      });
    }

    if (params.concurrencyGroupKey !== undefined) {
      must.push({ term: { concurrencyGroupKey: params.concurrencyGroupKey } });
    }

    if (params.omitStepRuns) {
      must.push({ bool: { must_not: { exists: { field: 'stepId' } } } });
    }

    const startedAtRange = buildTimeRangeFilter(
      'startedAt',
      params.startedAfter,
      params.startedBefore
    );
    if (startedAtRange) {
      must.push(startedAtRange);
    }

    const finishedAtRange = buildTimeRangeFilter(
      'finishedAt',
      params.finishedAfter,
      params.finishedBefore
    );
    if (finishedAtRange) {
      must.push(finishedAtRange);
    }

    const page = params.page ?? 1;
    const size = params.size ?? DEFAULT_PAGE_SIZE;
    const from = params.searchAfter?.length ? undefined : (page - 1) * size;
    const sort = params.sortField
      ? ([
          { [params.sortField]: { order: params.sortOrder ?? 'desc' } },
          { id: 'desc' },
        ] as estypes.Sort)
      : undefined;

    return searchWorkflowExecutions({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      logger: this.deps.logger,
      query: { bool: { must } },
      size,
      from,
      page,
      sort,
      searchAfter: params.searchAfter,
      collapse: params.collapse ? { field: params.collapse } : undefined,
      // First page only. Later pages reuse this flag. List filters stay off this query.
      // The name column follows the same document as the list, so a previous install's
      // named runs cannot turn it on for an empty history.
      namedExecutionQuery:
        documentFilter && !params.searchAfter?.length
          ? {
              bool: {
                must: [
                  documentFilter,
                  buildWorkflowExecutionsSpaceFilter(spaceId),
                  ...(params.accessControlFilter ? [params.accessControlFilter] : []),
                  { wildcard: { runName: { value: '?*' } } },
                ],
                must_not: [{ term: { deleted: true } }],
              },
            }
          : undefined,
    });
  }

  async getWorkflowExecutionStatusCounts(
    {
      workflowIds,
      startedAfter,
      startedBefore,
      executionIds,
      accessControlFilter,
    }: WorkflowExecutionStatusCountsParams,
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    if (workflowIds.length === 0) {
      return {};
    }
    const startedAtRange = buildTimeRangeFilter('startedAt', startedAfter, startedBefore);
    try {
      const response = (await this.deps.workflowExecutionsDataClient.search({
        size: 0,
        track_total_hits: false,
        query: {
          bool: {
            must: [
              { terms: { workflowId: workflowIds } },
              buildWorkflowExecutionsSpaceFilter(spaceId),
              ...(accessControlFilter ? [accessControlFilter] : []),
              ...(startedAtRange ? [startedAtRange] : []),
              ...(executionIds ? [{ terms: { id: executionIds } }] : []),
            ],
            must_not: [{ exists: { field: 'stepId' } }],
          },
        },
        aggs: {
          byWorkflow: {
            terms: { field: 'workflowId', size: workflowIds.length },
            aggs: {
              byStatus: { terms: { field: 'status', size: Object.values(ExecutionStatus).length } },
            },
          },
        },
      })) as unknown as estypes.SearchResponse<unknown, StatusCountsAggs>;

      return toStatusCounts(response.aggregations?.byWorkflow.buckets);
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return {};
      }
      this.deps.logger.error(`Failed to count workflow executions by status: ${error}`);
      throw error;
    }
  }

  /**
   * For each given execution, the runs below it in a sub-workflow chain (`workflow.execute` or
   * `workflow.executeAsync`, at any depth), counted by status. Runs created before
   * `executionChain` was recorded have no chain and are left out.
   */
  async getDescendantExecutionStatusCounts(
    { executionIds, statuses, accessControlFilter }: DescendantExecutionStatusCountsParams,
    spaceId: string
  ): Promise<WorkflowExecutionStatusCounts> {
    const ids = [...new Set(executionIds)];
    if (ids.length === 0) {
      return {};
    }
    try {
      const response = (await this.deps.workflowExecutionsDataClient.search({
        size: 0,
        track_total_hits: false,
        query: {
          bool: {
            must: [
              { terms: { 'executionChain.executionId': ids } },
              buildWorkflowExecutionsSpaceFilter(spaceId),
              ...(accessControlFilter ? [accessControlFilter] : []),
              ...(statuses ? [{ terms: { status: statuses } }] : []),
            ],
            must_not: [{ exists: { field: 'stepId' } }],
          },
        },
        aggs: {
          byAncestor: {
            terms: { field: 'executionChain.executionId', include: ids, size: ids.length },
            aggs: {
              byStatus: { terms: { field: 'status', size: Object.values(ExecutionStatus).length } },
            },
          },
        },
      })) as unknown as estypes.SearchResponse<unknown, DescendantStatusCountsAggs>;

      return toStatusCounts(response.aggregations?.byAncestor.buckets);
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return {};
      }
      this.deps.logger.error(`Failed to count descendant workflow executions by status: ${error}`);
      throw error;
    }
  }

  async searchExecutionsView(
    params: SearchExecutionsViewParams,
    spaceId: string
  ): Promise<WorkflowExecutionListDto> {
    const must: estypes.QueryDslQueryContainer[] = [
      buildWorkflowExecutionsSpaceFilter(spaceId),
      ...(params.accessControlFilter ? [params.accessControlFilter] : []),
    ];

    if (params.query) {
      must.push(params.query);
    }
    if (params.statuses?.length) {
      must.push({ terms: { status: params.statuses } });
    }
    if (params.executionTypes?.length === 1) {
      const isTestRun = params.executionTypes[0] === ExecutionType.TEST;
      if (isTestRun) {
        must.push({ term: { isTestRun } });
      } else {
        must.push({
          bool: {
            should: [
              { term: { isTestRun: false } },
              { bool: { must_not: { exists: { field: 'isTestRun' } } } },
            ],
            minimum_should_match: 1,
          },
        });
      }
    }
    if (params.executedBy?.length) {
      must.push({ terms: { executedBy: params.executedBy } });
    }
    if (params.concurrencyGroupKey !== undefined) {
      must.push({ term: { concurrencyGroupKey: params.concurrencyGroupKey } });
    }

    const startedAtRange = buildTimeRangeFilter(
      'startedAt',
      params.startedAfter,
      params.startedBefore
    );
    if (startedAtRange) must.push(startedAtRange);

    const finishedAtRange = buildTimeRangeFilter(
      'finishedAt',
      params.finishedAfter,
      params.finishedBefore
    );
    if (finishedAtRange) must.push(finishedAtRange);

    const managedMustNot = params.includeManagedExecutions
      ? []
      : [buildManagedWorkflowExecutionsFilter()];

    const page = params.page ?? 1;
    const size = params.size ?? DEFAULT_PAGE_SIZE;
    const from = (page - 1) * size;
    const sort = params.sortField
      ? [
          { [params.sortField]: { order: params.sortOrder ?? 'desc' } },
          ...(params.collapse === 'workflowId' ? [{ id: 'desc' as const }] : []),
        ]
      : undefined;

    return searchWorkflowExecutions({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      logger: this.deps.logger,
      query: {
        bool: {
          must,
          must_not: [{ exists: { field: 'stepId' } }, ...managedMustNot],
        },
      },
      sort,
      from,
      size,
      page,
      collapse: params.collapse ? { field: params.collapse } : undefined,
    });
  }

  async getStepExecutions(params: GetStepExecutionParams, spaceId: string) {
    const searchResult = await searchStepExecutions({
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      logger: this.deps.logger,
      workflowExecutionId: params.executionId,
      additionalQuery: { term: { id: params.id } },
      spaceId,
      sourceExcludes: STEP_PAYLOAD_SOURCE_EXCLUDES,
    });
    await this.attachStepPayloads(searchResult.results, { input: true, output: true });
    return searchResult.results;
  }

  async searchStepExecutions(
    params: SearchStepExecutionsParams,
    spaceId: string
  ): Promise<StepExecutionListResult> {
    const payloads = payloadSourceRequest(params);
    // An explicitly empty array means "no runs", so the clause is built whenever the caller
    // supplied one at all — an empty `terms` matches nothing, which is what was asked for.
    const workflowRunFilter = params.workflowExecutionIds && {
      terms: { workflowRunId: params.workflowExecutionIds },
    };

    const result = await searchStepExecutions({
      stepExecutionsDataClient: this.deps.stepExecutionsDataClient,
      logger: this.deps.logger,
      workflowId: params.workflowUid ? undefined : params.workflowId,
      workflowUid: params.workflowUid,
      stepId: params.stepId,
      stepType: params.stepType,
      additionalQuery: workflowRunFilter || undefined,
      spaceId,
      sourceExcludes: STEP_PAYLOAD_SOURCE_EXCLUDES,
      sourceIncludes: payloads.sourceIncludes,
      page: params.page,
      size: params.size,
      startedAfter: params.startedAfter,
      startedBefore: params.startedBefore,
    });
    await this.attachStepPayloads(result.results, {
      input: payloads.includeInput,
      output: payloads.includeOutput,
      payloadPaths: payloads.payloadPaths,
    });
    return result;
  }

  async getExecutionLogs(params: ExecutionLogsParams): Promise<LogSearchResult> {
    if (!this.deps.workflowEventLoggerService) {
      throw new Error('WorkflowEventLoggerService not initialized');
    }
    return this.deps.workflowEventLoggerService.getExecutionLogs(params);
  }

  async getStepLogs(params: StepLogsParams): Promise<LogSearchResult> {
    if (!this.deps.workflowEventLoggerService) {
      throw new Error('WorkflowEventLoggerService not initialized');
    }
    return this.deps.workflowEventLoggerService.getStepLogs(params);
  }

  /**
   * Lists active `waitForInput` step executions for a space.
   *
   * Pending rows exclude settled steps and rows that have already been claimed
   * by a response audit stamp. Soft-deleted parent workflows are filtered out
   * at read time because step executions are retained unless the workflow is
   * hard-deleted.
   */
  async listWaitingForInputSteps(
    spaceId: string,
    {
      page = 1,
      perPage = 100,
      includeReasoning = false,
      accessControlFilter,
    }: WaitForInputListOptions = {}
  ): Promise<WaitForInputListResult> {
    const from = Math.max(0, (page - 1) * perPage);
    let response: estypes.SearchResponse<EsWorkflowStepExecution>;
    try {
      response = await this.deps.stepExecutionsDataClient.search({
        query: {
          bool: {
            must: [
              { term: { spaceId } },
              { term: { status: 'waiting_for_input' } },
              ...(accessControlFilter ? [accessControlFilter] : []),
            ],
            // `hitl.respondedAt` marks a claimed response that Task Manager
            // may not have resumed yet; it belongs to the processed listing.
            must_not: [
              { exists: { field: 'finishedAt' } },
              { exists: { field: 'hitl.respondedAt' } },
            ],
          },
        },
        sort: [{ startedAt: { order: 'desc' } }],
        from,
        size: perPage,
        track_total_hits: true,
        _source: { excludes: STEP_PAYLOAD_SOURCE_EXCLUDES },
      });
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return {
          results: [],
          total: 0,
          reasoningByStepId: new Map(),
          deletedWorkflowIds: new Set(),
        };
      }
      this.deps.logger.error(`Failed to list waiting-for-input step executions: ${error}`);
      throw error;
    }

    const total =
      typeof response.hits.total === 'number'
        ? response.hits.total
        : (response.hits.total?.value ?? 0);

    const allResults = response.hits.hits
      .map((hit) => hit._source)
      .filter((src): src is EsWorkflowStepExecution => Boolean(src));

    if (allResults.length === 0) {
      return {
        results: allResults,
        total,
        reasoningByStepId: new Map(),
        deletedWorkflowIds: new Set(),
      };
    }

    await this.attachStepPayloads(allResults, { input: true, output: false });

    const distinctWorkflowIds = Array.from(
      new Set(
        allResults
          .map((r) => r.workflowId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      )
    );

    // Resolve workflow deletion and optional predecessor reasoning in parallel.
    const [aliveIds, reasoningByStepId] = await Promise.all([
      this.getAliveWorkflowIds(distinctWorkflowIds, spaceId),
      includeReasoning
        ? this.resolvePredecessorReasoning(allResults, spaceId)
        : Promise.resolve(new Map<string, Record<string, unknown>>()),
    ]);

    if (aliveIds === null) {
      // Lookup itself failed (already logged). Fall back to unfiltered
      // results so a transient ES error does not hide active steps.
      return {
        results: allResults,
        total,
        reasoningByStepId,
        deletedWorkflowIds: new Set(),
      };
    }

    const results = allResults.filter((r) => r.workflowId && aliveIds.has(r.workflowId));
    const dropped = allResults.length - results.length;
    // `total` is per-page best-effort: we only know how many of the items in
    // *this page* were orphaned. Across pages the reported total may be
    // slightly optimistic, but it is monotonically corrected as the user
    // pages through. A precise cardinality would require a second
    // aggregation per call, which isn't worth it for a transient state.
    return {
      results,
      total: Math.max(0, total - dropped),
      reasoningByStepId,
      // Pending drops orphans outright, so no surviving row is from a deleted parent.
      deletedWorkflowIds: new Set(),
    };
  }

  /**
   * Lists processed `waitForInput` step executions for a space.
   *
   * A row is processed once it has either terminated or received a response
   * audit stamp. Unlike the pending listing, deleted parent workflows are
   * retained and reported via `deletedWorkflowIds`.
   */
  async listProcessedWaitForInputSteps(
    spaceId: string,
    {
      page = 1,
      perPage = 25,
      includeReasoning = false,
      q,
      channel,
      workflowId,
      respondedBy,
      sortOrder = 'desc',
      accessControlFilter,
    }: WaitForInputListOptions & ProcessedWaitForInputFilters = {}
  ): Promise<WaitForInputListResult> {
    const from = Math.max(0, (page - 1) * perPage);
    const filterMust = buildHistoryFilterClauses({ channel, workflowId, respondedBy, q });
    if (accessControlFilter) filterMust.push(accessControlFilter);
    let response: estypes.SearchResponse<EsWorkflowStepExecution>;
    try {
      response = await this.deps.stepExecutionsDataClient.search({
        query: {
          bool: {
            must: [{ term: { spaceId } }, { term: { stepType: 'waitForInput' } }, ...filterMust],
            should: PROCESSED_WAIT_FOR_INPUT_SHOULD,
            minimum_should_match: 1,
          },
        },
        // Keep claimed-but-not-yet-resumed rows in the same relative position
        // after the engine later writes `finishedAt`.
        sort: [
          { 'hitl.respondedAt': { order: sortOrder, missing: '_last' } },
          { finishedAt: { order: sortOrder, missing: '_last' } },
        ],
        from,
        size: perPage,
        track_total_hits: true,
        _source: { excludes: STEP_PAYLOAD_SOURCE_EXCLUDES },
      });
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return {
          results: [],
          total: 0,
          reasoningByStepId: new Map(),
          deletedWorkflowIds: new Set(),
        };
      }
      this.deps.logger.error(`Failed to list processed wait-for-input step executions: ${error}`);
      throw error;
    }

    const total =
      typeof response.hits.total === 'number'
        ? response.hits.total
        : (response.hits.total?.value ?? 0);

    const allResults = response.hits.hits
      .map((hit) => hit._source)
      .filter((src): src is EsWorkflowStepExecution => Boolean(src));

    if (allResults.length === 0) {
      return {
        results: allResults,
        total,
        reasoningByStepId: new Map(),
        deletedWorkflowIds: new Set(),
      };
    }

    await this.attachStepPayloads(allResults, { input: true, output: true });

    const distinctWorkflowIds = Array.from(
      new Set(
        allResults
          .map((r) => r.workflowId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      )
    );

    // Resolve workflow deletion and optional predecessor reasoning in parallel.
    const [aliveIds, reasoningByStepId] = await Promise.all([
      this.getAliveWorkflowIds(distinctWorkflowIds, spaceId),
      includeReasoning
        ? this.resolvePredecessorReasoning(allResults, spaceId)
        : Promise.resolve(new Map<string, Record<string, unknown>>()),
    ]);

    if (aliveIds === null) {
      return {
        results: allResults,
        total,
        reasoningByStepId,
        deletedWorkflowIds: new Set(),
      };
    }

    // Processed rows are retained when their parent workflow is deleted; the
    // caller can decide how to display the deleted source.
    const deletedWorkflowIds = new Set(distinctWorkflowIds.filter((id) => !aliveIds.has(id)));
    return {
      results: allResults,
      total,
      reasoningByStepId,
      deletedWorkflowIds,
    };
  }

  /**
   * Returns facet buckets for processed `waitForInput` rows.
   *
   * Facets use the same baseline as `listProcessedWaitForInputSteps`, without
   * caller-supplied filters and without parent-workflow deletion filtering.
   */
  async listProcessedWaitForInputFacets(
    spaceId: string,
    {
      maxBuckets = 50,
      accessControlFilter,
    }: { maxBuckets?: number; accessControlFilter?: estypes.QueryDslQueryContainer } = {}
  ): Promise<ProcessedWaitForInputFacets> {
    let response: estypes.SearchResponse<EsWorkflowStepExecution, ProcessedWaitForInputFacetAggs>;
    try {
      response = (await this.deps.stepExecutionsDataClient.search({
        // `size: 0` — we only want the aggs, not the matching docs.
        size: 0,
        query: {
          bool: {
            must: [
              { term: { spaceId } },
              { term: { stepType: 'waitForInput' } },
              ...(accessControlFilter ? [accessControlFilter] : []),
            ],
            should: PROCESSED_WAIT_FOR_INPUT_SHOULD,
            minimum_should_match: 1,
          },
        },
        aggs: {
          channel: { terms: { field: 'hitl.channel', size: maxBuckets } },
          respondedBy: { terms: { field: 'hitl.respondedBy', size: maxBuckets } },
        },
        track_total_hits: false,
      })) as unknown as estypes.SearchResponse<
        EsWorkflowStepExecution,
        ProcessedWaitForInputFacetAggs
      >;
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return { channel: [], respondedBy: [] };
      }
      this.deps.logger.error(`Failed to compute processed wait-for-input facets: ${error}`);
      throw error;
    }

    return {
      channel: bucketsToFacet(response.aggregations?.channel?.buckets),
      respondedBy: bucketsToFacet(response.aggregations?.respondedBy?.buckets),
    };
  }

  /**
   * Best-effort lookup of reasoning from the output document of the completed
   * step that finished immediately before each wait step started.
   */
  private async resolvePredecessorReasoning(
    steps: EsWorkflowStepExecution[],
    spaceId: string
  ): Promise<Map<string, Record<string, unknown>>> {
    const reasoningByStepId = new Map<string, Record<string, unknown>>();

    const runIds = Array.from(
      new Set(
        steps
          .map((step) => step.workflowRunId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      )
    );
    const waitStarts = steps
      .map((step) => step.startedAt)
      .filter(
        (startedAt): startedAt is string => typeof startedAt === 'string' && startedAt.length > 0
      );
    if (runIds.length === 0 || waitStarts.length === 0) {
      return reasoningByStepId;
    }
    const maxWaitStart = waitStarts.reduce((latest, current) =>
      current > latest ? current : latest
    );

    let response: estypes.SearchResponse<EsWorkflowStepExecution>;
    try {
      response = await this.deps.stepExecutionsDataClient.search({
        query: {
          bool: {
            must: [
              { term: { spaceId } },
              { terms: { workflowRunId: runIds } },
              { term: { status: 'completed' } },
              { range: { finishedAt: { lte: maxWaitStart } } },
            ],
          },
        },
        // Most-recent-first within each run so the first candidate at or
        // before a wait step's start is its immediate predecessor.
        sort: [
          { workflowRunId: { order: 'asc' } },
          { finishedAt: { order: 'desc', missing: '_last' } },
        ],
        // Metadata only. The output document id is output: plus the step _id.
        _source: { includes: ['workflowRunId', 'finishedAt'] },
        size: PREDECESSOR_REASONING_MAX_HITS,
        track_total_hits: false,
      });
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return reasoningByStepId;
      }
      // Reasoning is optional context; do not fail the listing if lookup fails.
      this.deps.logger.warn(`Failed to resolve predecessor reasoning: ${error}`);
      return reasoningByStepId;
    }

    const hits = response?.hits?.hits ?? [];
    const completedByRun = new Map<string, Array<{ finishedAt?: string; outputId: string }>>();
    for (const hit of hits) {
      const source = hit._source;
      if (source?.workflowRunId && hit._id) {
        const forRun = completedByRun.get(source.workflowRunId) ?? [];
        forRun.push({
          finishedAt: source.finishedAt,
          outputId: executionIoId('output', hit._id),
        });
        completedByRun.set(source.workflowRunId, forRun);
      }
    }

    const predecessorOutputIdByStepId = new Map<string, string>();
    for (const step of steps) {
      const outputId = immediatePredecessorOutputId(step, completedByRun);
      if (step.id && outputId) {
        predecessorOutputIdByStepId.set(step.id, outputId);
      }
    }

    const reasoningByOutputId = new Map<string, Record<string, unknown>>();
    const outputIds = [...new Set(predecessorOutputIdByStepId.values())];
    if (outputIds.length > 0) {
      try {
        const { items } = await this.deps.executionsIoDataClient.getByIds(outputIds, {
          sourceIncludes: ['value.reasoning'],
        });
        for (const item of items) {
          const reasoning = extractReasoning(item.document.value);
          if (reasoning) {
            reasoningByOutputId.set(item.document.id, reasoning);
          }
        }
      } catch (error) {
        this.deps.logger.warn(`Failed to resolve predecessor reasoning: ${error}`);
        return reasoningByStepId;
      }
    }

    for (const [stepId, outputId] of predecessorOutputIdByStepId) {
      const reasoning = reasoningByOutputId.get(outputId);
      if (reasoning) {
        reasoningByStepId.set(stepId, reasoning);
      }
    }

    return reasoningByStepId;
  }

  /**
   * Returns the subset of `ids` that point to alive workflows in `spaceId`
   * — i.e. exist in `.workflows-workflows` and are not soft-deleted
   * (`deleted_at` not set). Returns `null` if the lookup itself errored so
   * the caller can fall back to unfiltered behaviour.
   */
  private async getAliveWorkflowIds(ids: string[], spaceId: string): Promise<Set<string> | null> {
    if (ids.length === 0) {
      return new Set();
    }
    try {
      const response = await this.deps.esClient.search<unknown>({
        index: WORKFLOWS_INDEX,
        query: {
          bool: {
            must: [{ ids: { values: ids } }, { term: { spaceId } }],
            must_not: [{ exists: { field: 'deleted_at' } }],
          },
        },
        _source: false,
        size: ids.length,
        track_total_hits: false,
      });
      const alive = new Set<string>();
      for (const hit of response.hits.hits) {
        if (hit._id) alive.add(hit._id);
      }
      return alive;
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        // Fresh install / test env: no workflows index yet means no alive
        // workflows, so every step execution is by definition an orphan.
        return new Set();
      }
      this.deps.logger.warn(
        `Failed to validate parent workflows for wait-for-input listing; returning unfiltered results: ${error}`
      );
      return null;
    }
  }

  /**
   * Returns the HITL wait step currently blocking the run, whether or not it
   * has already been claimed, so the atomic `markStepAsResponded` write stays
   * the single first-writer-wins arbiter for concurrent resumes. Callers that
   * already know the step id (inbox, Kibana UI, Scout) should pass it and skip
   * this lookup.
   */
  async getWaitingStepExecutionId(executionId: string, spaceId: string): Promise<string | null> {
    try {
      const { items } = await this.deps.workflowExecutionsDataClient.getByIds([executionId], {
        sourceIncludes: ['spaceId', 'stepExecutionIds'],
      });
      const execution = items[0]?.document;
      if (!execution || execution.spaceId !== spaceId) return null;
      if (execution.stepExecutionIds?.length) {
        const { items: steps } = await this.deps.stepExecutionsDataClient.getByIds(
          execution.stepExecutionIds,
          {
            sourceIncludes: [
              'id',
              'spaceId',
              'workflowRunId',
              'stepType',
              'status',
              'finishedAt',
              'state',
            ],
          }
        );
        return (
          steps.findLast(
            ({ document: step }) =>
              step.spaceId === spaceId &&
              step.workflowRunId === executionId &&
              (step.stepType === 'waitForInput' ||
                step.stepType === 'waitForApproval' ||
                step.state?.breakpointPaused === true) &&
              step.status === 'waiting_for_input' &&
              !step.finishedAt
          )?.document.id ?? null
        );
      }
      const response = (await this.deps.stepExecutionsDataClient.search({
        query: {
          bool: {
            must: [
              { term: { workflowRunId: executionId } },
              { term: { spaceId } },
              { terms: { stepType: ['waitForInput', 'waitForApproval'] } },
              { term: { status: 'waiting_for_input' } },
            ],
            must_not: [{ exists: { field: 'finishedAt' } }],
          },
        },
        _source: ['id'],
        sort: [{ startedAt: { order: 'desc' } }],
        size: 1,
        track_total_hits: false,
      })) as estypes.SearchResponse<EsWorkflowStepExecution>;
      const hit = response.hits.hits[0];
      return hit?._source?.id ?? hit?._id ?? null;
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return null;
      }
      this.deps.logger.warn(
        `Failed to resolve the waiting step execution for ${executionId} in space ${spaceId}: ${error}`
      );
      throw error;
    }
  }

  async getStepExecution(
    params: GetStepExecutionParams,
    spaceId: string
  ): Promise<EsWorkflowStepExecution | null> {
    const { executionId, id } = params;
    // Step writes use refresh:false. Search misses the doc until the next refresh, so an
    // external resume link used immediately after the wait starts is rejected. getByIds
    // reads the translog.
    let stepExecution: EsWorkflowStepExecution | undefined;
    try {
      const { items } = await this.deps.stepExecutionsDataClient.getByIds([id], {
        sourceExcludes: STEP_PAYLOAD_SOURCE_EXCLUDES,
      });
      stepExecution = items[0]?.document;
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return null;
      }
      throw error;
    }

    if (
      !stepExecution ||
      stepExecution.workflowRunId !== executionId ||
      stepExecution.spaceId !== spaceId
    ) {
      return null;
    }

    await this.attachStepPayloads([stepExecution], { input: true, output: true });
    return stepExecution;
  }

  /**
   * The newest document of one step id in one execution with a non-null output, else the newest
   * document of that step id. A projected mget of the run's step ids picks the candidates, which
   * are then read in full newest first until one has an output, so every read is real-time. Runs
   * without `stepExecutionIds` predate that field and are searched instead.
   */
  async getStepExecutionByStepId(
    {
      executionId,
      stepId,
      stepExecutionIds,
    }: GetStepExecutionByStepIdParams & { stepExecutionIds?: string[] },
    spaceId: string
  ): Promise<EsWorkflowStepExecution | null> {
    if (!stepExecutionIds?.length) {
      return this.searchStepExecutionByStepId(executionId, stepId, spaceId);
    }
    const isOfThisStep = (step: EsWorkflowStepExecution) =>
      step.stepId === stepId && step.workflowRunId === executionId && step.spaceId === spaceId;
    const candidates = await this.getStepExecutionsInBatches(stepExecutionIds, {
      sourceIncludes: ['id', 'stepId', 'startedAt', 'workflowRunId', 'spaceId'],
    });
    const ids = candidates
      .filter(isOfThisStep)
      .sort(byStartedAtDesc)
      .map(({ id }) => id);
    let newest: EsWorkflowStepExecution | undefined;
    for (let start = 0; start < ids.length; start += STEP_EXECUTIONS_BATCH_SIZE) {
      const { items } = await this.deps.stepExecutionsDataClient.getByIds(
        ids.slice(start, start + STEP_EXECUTIONS_BATCH_SIZE)
      );
      // Each read resolves ids across backing and legacy indices again, so it can return a copy
      // of another run or space.
      const steps = items
        .map(({ document }) => document)
        .filter(isOfThisStep)
        .sort(byStartedAtDesc);
      newest ??= steps[0];
      const withOutput = steps.find(({ output }) => output != null);
      if (withOutput) return withOutput;
    }
    return newest ?? null;
  }

  private async getStepExecutionsInBatches(
    ids: string[],
    options?: GetStepExecutionsByIdsOptions
  ): Promise<EsWorkflowStepExecution[]> {
    const steps: EsWorkflowStepExecution[] = [];
    for (let start = 0; start < ids.length; start += STEP_EXECUTIONS_BATCH_SIZE) {
      const { items } = await this.deps.stepExecutionsDataClient.getByIds(
        ids.slice(start, start + STEP_EXECUTIONS_BATCH_SIZE),
        options
      );
      steps.push(...items.map(({ document }) => document));
    }
    return steps;
  }

  /**
   * Pages with `search_after` until a page holds an output, so a step that ran more times than
   * the result window is still read past it. Throws on an incomplete page.
   */
  private async searchStepExecutionByStepId(
    executionId: string,
    stepId: string,
    spaceId: string
  ): Promise<EsWorkflowStepExecution | null> {
    let newest: EsWorkflowStepExecution | undefined;
    let searchAfter: estypes.SortResults | undefined;
    try {
      do {
        const response = await this.deps.stepExecutionsDataClient.search({
          query: {
            bool: {
              must: [
                { term: { spaceId } },
                { term: { workflowRunId: executionId } },
                { term: { stepId } },
              ],
            },
          },
          sort: [{ startedAt: { order: 'desc' } }, { id: { order: 'asc' } }],
          size: STEP_EXECUTIONS_BATCH_SIZE,
          track_total_hits: false,
          allow_partial_search_results: false,
          ...(searchAfter ? { search_after: searchAfter } : {}),
        });
        if (response.timed_out || response._shards.failed > 0) {
          throw new Error(
            `Incomplete search for the steps "${stepId}" of execution ${executionId}.`
          );
        }
        const { hits } = response.hits;
        const steps = hits.map((hit) => hit._source as EsWorkflowStepExecution);
        newest ??= steps[0];
        const withOutput = steps.find(({ output }) => output != null);
        if (withOutput) return withOutput;
        searchAfter = hits.length === STEP_EXECUTIONS_BATCH_SIZE ? hits.at(-1)?.sort : undefined;
      } while (searchAfter);
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return null;
      }
      throw error;
    }
    return newest ?? null;
  }

  /**
   * Claims a `waitForInput` step by writing HITL audit metadata before resume.
   *
   * Returns the claim when this caller won it, or `null` when the doc is
   * missing, belongs to another space or to an execution other than
   * `executionId`, is not a HITL wait step, has already settled (terminal
   * status or `finishedAt` set), or was already claimed. Unexpected ES
   * failures are rethrown. `refreshImmediately` forces a refresh instead of
   * waiting for the next scheduled one (5s on Serverless).
   */
  async markStepAsResponded(
    stepExecutionId: string,
    executionId: string,
    audit: { respondedBy: string; respondedAt: string; channel?: string },
    spaceId: string,
    { refreshImmediately = false }: { refreshImmediately?: boolean } = {}
  ): Promise<HitlStepClaim | null> {
    const claimUpdater = createMarkStepAsRespondedUpdater(audit, spaceId, executionId);
    // The bulk helper re-runs the updater after a version conflict and only the last patch can land.
    let claimedSource: MarkStepAsRespondedCurrent | undefined;
    try {
      const { items } = await this.deps.stepExecutionsDataClient.bulk({
        refresh: refreshImmediately ? true : 'wait_for',
        items: [
          bulkUpdaterItem<
            EsWorkflowStepExecution,
            (typeof MARK_STEP_AS_RESPONDED_SOURCE_FIELDS)[number]
          >({
            operation: 'update',
            documentId: stepExecutionId,
            sourceFields: MARK_STEP_AS_RESPONDED_SOURCE_FIELDS,
            retryOnConflict: 3,
            updater: (current) => {
              const patch = claimUpdater(current);
              claimedSource = patch === 'noop' ? undefined : current;
              return patch;
            },
          }),
        ],
      });

      const writeResult = getBulkUpdaterWriteResult(items[0]);
      if (writeResult === 'conflict') {
        // Retries were exhausted without a write; this is not a lost claim, so surface it.
        throw new Error(`Version conflict claiming step execution ${stepExecutionId}`);
      }
      if (writeResult !== 'updated') {
        return null;
      }

      const { respondedBy, respondedAt, channel } = audit;
      const strippedToken = claimedSource ? getStrippedHitlToken(claimedSource) : undefined;
      return {
        respondedBy,
        respondedAt,
        ...(channel != null ? { channel } : {}),
        ...(strippedToken ? { strippedToken } : {}),
      };
    } catch (error) {
      this.deps.logger.error(
        `Failed to mark step execution ${stepExecutionId} as responded: ${error}`
      );
      throw error;
    }
  }

  /**
   * Releases a claim written by `markStepAsResponded` whose resume was not applied, restoring the
   * external-resume token it stripped.
   *
   * Returns `true` when the claim was released, or `false` when the doc is
   * missing, belongs to another space, has settled, or no longer holds this
   * claim. Unexpected ES failures are rethrown.
   */
  async releaseHitlStepClaim(
    stepExecutionId: string,
    claim: HitlStepClaim,
    spaceId: string
  ): Promise<boolean> {
    try {
      const { items } = await this.deps.stepExecutionsDataClient.bulk({
        refresh: 'wait_for',
        items: [
          bulkUpdaterItem<
            EsWorkflowStepExecution,
            (typeof MARK_STEP_AS_RESPONDED_SOURCE_FIELDS)[number]
          >({
            operation: 'update',
            documentId: stepExecutionId,
            sourceFields: MARK_STEP_AS_RESPONDED_SOURCE_FIELDS,
            retryOnConflict: 3,
            updater: createReleaseHitlStepClaimUpdater(claim, spaceId),
          }),
        ],
      });

      const writeResult = getBulkUpdaterWriteResult(items[0]);
      if (writeResult === 'conflict') {
        throw new Error(
          `Version conflict releasing the claim on step execution ${stepExecutionId}`
        );
      }
      return writeResult === 'updated';
    } catch (error) {
      this.deps.logger.error(
        `Failed to release the claim on step execution ${stepExecutionId}: ${error}`
      );
      throw error;
    }
  }

  /** Drops any payload copied from the step document, then fills the requested sides from IO. */
  private async attachStepPayloads(
    steps: EsWorkflowStepExecution[],
    {
      input,
      output,
      payloadPaths,
    }: { input: boolean; output: boolean; payloadPaths?: readonly string[] }
  ): Promise<void> {
    omitEmbeddedStepPayloads(steps);
    if (!input && !output) {
      return;
    }
    await hydrateExecutionIo({
      executionsIoDataClient: this.deps.executionsIoDataClient,
      stepExecutions: steps,
      includeInput: input,
      includeOutput: output,
      payloadPaths,
    });
  }
}

/**
 * Builds additional `must` clauses for processed wait-for-input filters.
 */
function buildHistoryFilterClauses({
  channel,
  workflowId,
  respondedBy,
  q,
}: ProcessedWaitForInputFilters): estypes.QueryDslQueryContainer[] {
  const filterMust: estypes.QueryDslQueryContainer[] = [];
  if (channel && channel.length > 0) {
    filterMust.push({ terms: { 'hitl.channel': channel } });
  }
  if (workflowId && workflowId.length > 0) {
    filterMust.push({ terms: { workflowId } });
  }
  if (respondedBy && respondedBy.length > 0) {
    filterMust.push({ terms: { 'hitl.respondedBy': respondedBy } });
  }
  if (q && q.length > 0) {
    // Avoid leading-wildcard scans on keyword fields.
    filterMust.push({
      bool: {
        should: ['hitl.respondedBy', 'workflowId', 'stepId'].map((field) => ({
          prefix: {
            [field]: {
              value: q,
              case_insensitive: true,
            },
          },
        })),
        minimum_should_match: 1,
      },
    });
  }
  return filterMust;
}

function isStepPayloadSourcePath(path: string): boolean {
  return (
    path === 'input' || path === 'output' || path.startsWith('input.') || path.startsWith('output.')
  );
}

/**
 * `sourceIncludes` wins over the include flags. Payload paths in that list are not sent to the
 * step index; they are passed through as `payloadPaths` so hydrate can project each IO side
 * separately. A bare `input` or `output` loads that side's full document without clearing the
 * other side's field list.
 */
function payloadSourceRequest(params: {
  sourceIncludes?: string[];
  includeInput?: boolean;
  includeOutput?: boolean;
}): {
  sourceIncludes?: string[];
  includeInput: boolean;
  includeOutput: boolean;
  payloadPaths?: string[];
} {
  if (!params.sourceIncludes?.length) {
    return {
      includeInput: Boolean(params.includeInput),
      includeOutput: Boolean(params.includeOutput),
    };
  }

  const includeInput = params.sourceIncludes.some(
    (path) => path === 'input' || path.startsWith('input.')
  );
  const includeOutput = params.sourceIncludes.some(
    (path) => path === 'output' || path.startsWith('output.')
  );
  const payloadPaths = params.sourceIncludes.filter(isStepPayloadSourcePath);
  const sourceIncludes = params.sourceIncludes.filter((path) => !isStepPayloadSourcePath(path));
  if (includeInput && !sourceIncludes.includes('inputId')) {
    sourceIncludes.push('inputId');
  }
  if (includeOutput && !sourceIncludes.includes('outputId')) {
    sourceIncludes.push('outputId');
  }
  return {
    sourceIncludes,
    includeInput,
    includeOutput,
    payloadPaths,
  };
}

function omitEmbeddedStepPayloads(steps: EsWorkflowStepExecution[]): void {
  for (const step of steps) {
    delete step.input;
    delete step.output;
  }
}

/**
 * The completed step that finished at or before `startedAt`. Candidates are
 * already ordered finishedAt-desc within the run.
 */
function immediatePredecessorOutputId(
  step: EsWorkflowStepExecution,
  completedByRun: ReadonlyMap<string, Array<{ finishedAt?: string; outputId: string }>>
): string | undefined {
  const { id, workflowRunId, startedAt } = step;
  const candidates =
    id && workflowRunId && startedAt ? completedByRun.get(workflowRunId) : undefined;
  if (!candidates || !startedAt) {
    return undefined;
  }
  const predecessor = candidates.find(
    (candidate) => typeof candidate.finishedAt === 'string' && candidate.finishedAt <= startedAt
  );
  return predecessor?.outputId;
}

/**
 * Pull a plain-object `reasoning` value out of a step output, when present.
 */
function extractReasoning(output: unknown): Record<string, unknown> | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return undefined;
  }
  const reasoning = (output as Record<string, unknown>).reasoning;
  if (!reasoning || typeof reasoning !== 'object' || Array.isArray(reasoning)) {
    return undefined;
  }
  return reasoning as Record<string, unknown>;
}

/** Convert ES `terms` agg buckets into `{ value, count }` entries. */
function bucketsToFacet(
  buckets: estypes.AggregationsStringTermsAggregate['buckets'] | undefined
): Array<{ value: string; count: number }> {
  if (!buckets || !Array.isArray(buckets)) {
    return [];
  }
  return buckets
    .map((bucket) => ({
      value: typeof bucket.key === 'string' ? bucket.key : String(bucket.key ?? ''),
      count: bucket.doc_count,
    }))
    .filter((entry) => entry.value.length > 0);
}

const toStatusCounts = (
  buckets: StatusCountsAggs['byWorkflow']['buckets'] | undefined
): WorkflowExecutionStatusCounts =>
  Object.fromEntries(
    (Array.isArray(buckets) ? buckets : []).map((bucket) => {
      const statusBuckets = bucket.byStatus.buckets;
      return [
        String(bucket.key),
        Object.fromEntries(
          (Array.isArray(statusBuckets) ? statusBuckets : []).map((statusBucket) => [
            String(statusBucket.key),
            statusBucket.doc_count,
          ])
        ),
      ];
    })
  );
