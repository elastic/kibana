/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows';
import type {
  EsWorkflowExecution,
  EsWorkflowStepExecution,
  WorkflowExecutionDto,
  WorkflowExecutionListDto,
  WorkflowExecutionTreeDto,
} from '@kbn/workflows';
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
  getWorkflowExecutionTree,
  hasWorkflowExecutionRelatives,
} from '../api/lib/get_workflow_execution_tree';
import {
  searchStepExecutions,
  type StepExecutionListResult,
} from '../api/lib/search_step_executions';
import { searchWorkflowExecutions } from '../api/lib/search_workflow_executions';
import type {
  GetExecutionStepExecutionsParams,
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

  async getWorkflowExecutionTree(
    executionId: string,
    spaceId: string,
    options: { getVisibleRunIds: (runs: EsWorkflowExecution[]) => Promise<Set<string>> }
  ): Promise<WorkflowExecutionTreeDto> {
    return getWorkflowExecutionTree({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      executionId,
      spaceId,
      getVisibleRunIds: options.getVisibleRunIds,
    });
  }

  async hasWorkflowExecutionRelatives(executionId: string, spaceId: string): Promise<boolean> {
    return hasWorkflowExecutionRelatives({
      workflowExecutionsDataClient: this.deps.workflowExecutionsDataClient,
      executionId,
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
   * Returns the HITL wait step currently blocking the run, whether or not it
   * has already been claimed, so the atomic `markStepAsResponded` write stays
   * the single first-writer-wins arbiter for concurrent resumes. Callers that
   * already know the step id (Kibana UI, Scout) should pass it and skip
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
