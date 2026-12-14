/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import pMap from 'p-map';
import type { KibanaRequest } from '@kbn/core/server';
import type {
  EsWorkflowExecution,
  WorkflowAggsDto,
  WorkflowDetailDto,
  WorkflowExecutionHistoryModel,
  WorkflowListDto,
  WorkflowStatsDto,
} from '@kbn/workflows';
import type { ManagedFilter } from '@kbn/workflows/server';
import { buildWorkflowFilters } from '@kbn/workflows/server';
import type { WorkflowListItemDto, WorkflowSortField } from '@kbn/workflows/types/v1';

import type { WorkflowSearchDeps } from './types';
import { CREATOR_SUB_AGGS, labelCreatorBuckets } from './workflow_creator_labels';
import type { WorkflowLookupItem } from '../../common/lib/workflow_dependents/types';
import { isIndexNotFoundError } from '../api/lib/es_error_helpers';
import { paginateWithSearchAfter } from '../api/lib/paginate_with_search_after';
import { isCallableFromUnmanaged } from '../api/lib/workflow_dependents_impact';
import { transformStorageDocumentToWorkflowDto } from '../api/lib/workflow_dto_transform';
import {
  buildConditionalTermsFilters,
  buildWorkflowTextSearchClause,
} from '../api/lib/workflow_query_filters';
import type { GetWorkflowAggsOptions, GetWorkflowsParams } from '../api/workflows_management_api';
import type { WorkflowProperties } from '../storage/workflow_storage';
import { workflowIndexName } from '../storage/workflow_storage';

const DEFAULT_AGG_SIZE = 100;
const TAGS_AGG_SIZE = 1000;

const ES_SORT_FIELDS: Record<WorkflowSortField, string> = {
  name: 'name.keyword',
  enabled: 'enabled',
};

const buildVisibilityContextFilter = (
  managedFilter: GetWorkflowsParams['managedFilter'],
  visibilityContext: GetWorkflowsParams['visibilityContext']
): estypes.QueryDslQueryContainer | null => {
  if (!visibilityContext) {
    return null;
  }

  const contextFilter = { terms: { managedVisibilityContexts: visibilityContext } };

  if (managedFilter === 'managed') {
    return contextFilter;
  }

  if (managedFilter === 'all') {
    return {
      bool: {
        should: [{ bool: { must_not: [{ term: { managed: true } }] } }, contextFilter],
        minimum_should_match: 1,
      },
    };
  }

  return null;
};

const CREATED_BY_FIELD = 'createdBy';

interface WorkflowAggBucket {
  key: string | number | boolean;
  key_as_string?: string;
  doc_count: number;
}

type WorkflowAggsResponse = Record<
  string,
  estypes.AggregationsMultiBucketAggregateBase<WorkflowAggBucket>
>;

export class WorkflowSearchService {
  constructor(private readonly deps: WorkflowSearchDeps) {}

  async getWorkflowsSubscribedToTrigger(
    triggerId: string,
    spaceId: string
  ): Promise<WorkflowDetailDto[]> {
    const { esClient, logger } = this.deps;

    const pageSize = 1000;
    const MAX_PAGES = 50;
    const keepAlive = '1m';
    const indexPattern = `${workflowIndexName}-*`;
    const sort: estypes.Sort = [{ updated_at: { order: 'desc' } }, '_shard_doc'];
    const { must, must_not } = buildWorkflowFilters({
      space: { id: spaceId, includeGlobal: true },
      deleted: 'not_deleted',
    });
    must.push({ term: { enabled: true } }, { term: { triggerTypes: triggerId } });
    const query = { bool: { must, must_not } };
    const _source = [
      'name',
      'description',
      'enabled',
      'yaml',
      'definition',
      'createdBy',
      'lastUpdatedBy',
      'valid',
      'created_at',
      'updated_at',
      'workflowUid',
      'run_as_owner',
    ];

    const pitResponse = await esClient.openPointInTime({
      index: indexPattern,
      keep_alive: keepAlive,
      ignore_unavailable: true,
    });
    const pitId = pitResponse.id;

    try {
      const allHits: Array<{ _id: string; _source: WorkflowProperties }> = [];

      await paginateWithSearchAfter<WorkflowProperties>(
        {
          search: (searchAfter) =>
            esClient.search<WorkflowProperties>({
              pit: { id: pitId, keep_alive: keepAlive },
              size: pageSize,
              _source,
              query,
              sort,
              ...(searchAfter ? { search_after: searchAfter } : {}),
            }),
          pageSize,
          maxPages: MAX_PAGES,
          logger,
          operationName: `getWorkflowsSubscribedToTrigger(${triggerId}, ${spaceId})`,
          throwOnMissingSort: true,
        },
        async (hits) => {
          for (const hit of hits) {
            allHits.push({ _id: hit._id, _source: hit._source });
          }
        }
      );

      return allHits.map(({ _id, _source: source }) =>
        transformStorageDocumentToWorkflowDto(_id, source)
      );
    } finally {
      try {
        await esClient.closePointInTime({ id: pitId });
      } catch (closeErr) {
        logger.warn(`Failed to close PIT ${pitId}: ${closeErr}`);
      }
    }
  }

  /**
   * Returns the workflows in the space whose `calledWorkflowIds` contain any of `workflowIds`.
   * With `includeUnindexed`, it also returns every workflow saved before that field existed, so
   * the caller must check their definitions.
   */
  async findWorkflowsCalling(
    workflowIds: string[],
    spaceId: string,
    options: {
      accessControlFilter?: estypes.QueryDslQueryContainer;
      includeUnindexed?: boolean;
      managedFilter?: ManagedFilter;
    }
  ): Promise<WorkflowLookupItem[]> {
    const { esClient, logger } = this.deps;
    if (workflowIds.length === 0 && !options.includeUnindexed) {
      return [];
    }

    const pageSize = 1000;
    const keepAlive = '1m';
    const sort: estypes.Sort = [{ updated_at: { order: 'desc' } }, '_shard_doc'];
    const { must, must_not } = buildWorkflowFilters({
      space: { id: spaceId, includeGlobal: true },
      deleted: 'not_deleted',
      managed: options.managedFilter,
    });
    if (options.accessControlFilter) must.push(options.accessControlFilter);
    must.push({
      bool: {
        should: [
          { terms: { calledWorkflowIds: workflowIds } },
          ...(options.includeUnindexed
            ? [{ bool: { must_not: [{ term: { calledWorkflowIdsIndexed: true } }] } }]
            : []),
        ],
        minimum_should_match: 1,
      },
    });
    const query = { bool: { must, must_not } };

    const pitResponse = await esClient.openPointInTime({
      index: `${workflowIndexName}-*`,
      keep_alive: keepAlive,
      ignore_unavailable: true,
    });
    const pitId = pitResponse.id;

    try {
      const workflows: WorkflowLookupItem[] = [];
      const { truncated } = await paginateWithSearchAfter<WorkflowProperties>(
        {
          search: (searchAfter) =>
            esClient.search<WorkflowProperties>({
              pit: { id: pitId, keep_alive: keepAlive },
              size: pageSize,
              _source: ['name', 'enabled', 'definition', 'managed', 'originManagedWorkflowId'],
              query,
              // A caller on an unavailable shard would be missed, and the change reported safe.
              allow_partial_search_results: false,
              sort,
              ...(searchAfter ? { search_after: searchAfter } : {}),
            }),
          pageSize,
          logger,
          operationName: `findWorkflowsCalling(${spaceId})`,
          throwOnMissingSort: true,
        },
        async (hits) => {
          for (const { _id: id, _source: source } of hits) {
            workflows.push({
              id,
              name: source.name,
              enabled: source.enabled,
              definition: source.definition,
              managed: source.managed === true,
              callableFromUnmanaged: isCallableFromUnmanaged(source),
            });
          }
        }
      );
      if (truncated) {
        throw new Error(`findWorkflowsCalling(${spaceId}) found more workflows than it can read`);
      }
      return workflows;
    } finally {
      try {
        await esClient.closePointInTime({ id: pitId });
      } catch (closeErr) {
        logger.warn(`Failed to close PIT ${pitId}: ${closeErr}`);
      }
    }
  }

  async getWorkflows(
    params: GetWorkflowsParams,
    spaceId: string,
    options?: {
      includeExecutionHistory?: boolean;
      includeManagedExecutionHistory?: boolean;
      request?: KibanaRequest;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      executionAccessFilter?: estypes.QueryDslQueryContainer;
    }
  ): Promise<WorkflowListDto> {
    const {
      size = 100,
      page = 1,
      enabled,
      createdBy,
      tags,
      query,
      managedFilter,
      visibilityContext,
      sortField,
      sortOrder = 'asc',
    } = params;
    const from = (page - 1) * size;
    const resolvedManagedFilter = managedFilter ?? 'unmanaged';

    const { must, must_not } = buildWorkflowFilters({
      space: { id: spaceId, includeGlobal: true },
      deleted: 'not_deleted',
      managed: resolvedManagedFilter,
    });

    if (options?.accessControlFilter) must.push(options.accessControlFilter);

    must.push(
      ...buildConditionalTermsFilters([
        { field: 'enabled', values: enabled },
        { field: 'createdBy', values: createdBy },
        { field: 'tags', values: tags },
      ])
    );

    if (query) {
      must.push(buildWorkflowTextSearchClause(query));
    }
    const visibilityContextFilter = buildVisibilityContextFilter(
      resolvedManagedFilter,
      visibilityContext
    );
    if (visibilityContextFilter) {
      must.push(visibilityContextFilter);
    }

    const esSort = sortField
      ? [
          { [ES_SORT_FIELDS[sortField]]: { order: sortOrder } },
          { updated_at: { order: 'desc' as const } },
        ]
      : query
        ? ['_score' as const, { updated_at: { order: 'desc' as const } }]
        : [{ updated_at: { order: 'desc' as const } }];

    const searchResponse = await this.deps.workflowStorage.getClient().search({
      size,
      from,
      track_total_hits: true,
      query: {
        bool: { must, must_not },
      },
      sort: esSort,
    });

    const workflows = await pMap(
      searchResponse.hits.hits,
      async (hit): Promise<WorkflowListItemDto> => {
        if (!hit._source) {
          throw new Error('Missing _source in search result');
        }
        const workflow = transformStorageDocumentToWorkflowDto(hit._id, hit._source);
        return {
          ...workflow,
          ...(await this.deps.getRunAsStatus?.(hit._source)),
          description: workflow.description || '',
          definition: workflow.definition,
        };
      },
      { concurrency: 10 }
    );

    if (options?.includeExecutionHistory && workflows.length > 0) {
      const workflowIds = workflows
        .filter((workflow) => workflow.managed !== true || options.includeManagedExecutionHistory)
        .map((workflow) => workflow.id);
      const executionHistory = await this.getRecentExecutionsForWorkflows(workflowIds, spaceId);
      workflows.forEach((workflow) => {
        workflow.history = executionHistory[workflow.id] || [];
      });
    }

    return {
      page,
      size,
      total:
        typeof searchResponse.hits.total === 'number'
          ? searchResponse.hits.total
          : searchResponse.hits.total?.value || 0,
      results: workflows,
    };
  }

  async getWorkflowStats(
    spaceId: string,
    options?: {
      includeExecutionStats?: boolean;
      includeManagedExecutionStats?: boolean;
      request?: KibanaRequest;
      accessControlFilter?: estypes.QueryDslQueryContainer;
      executionAccessFilter?: estypes.QueryDslQueryContainer;
    }
  ): Promise<WorkflowStatsDto> {
    const statsFilter = buildWorkflowFilters({
      space: { id: spaceId, includeGlobal: true },
      deleted: 'not_deleted',
      managed: 'unmanaged',
    });
    if (options?.accessControlFilter) statsFilter.must.push(options.accessControlFilter);
    const statsResponse = await this.deps.workflowStorage.getClient().search({
      size: 0,
      track_total_hits: true,
      query: {
        bool: statsFilter,
      },
      aggs: {
        enabled_count: {
          filter: { term: { enabled: true } },
        },
        disabled_count: {
          filter: { term: { enabled: false } },
        },
      },
    });

    const aggs = statsResponse.aggregations;
    const workflowsStats: WorkflowStatsDto = {
      workflows: {
        enabled: aggs?.enabled_count.doc_count ?? 0,
        disabled: aggs?.disabled_count.doc_count ?? 0,
      },
    };

    if (options?.includeExecutionStats) {
      workflowsStats.executions = await this.getExecutionHistoryStats(spaceId, {
        includeManagedExecutions: options.includeManagedExecutionStats === true,
        accessControlFilter: options.executionAccessFilter,
      });
    }

    return workflowsStats;
  }

  async getWorkflowAggs(
    fields: string[],
    spaceId: string,
    options?: GetWorkflowAggsOptions
  ): Promise<WorkflowAggsDto> {
    const aggs: Record<string, estypes.AggregationsAggregationContainer> = {};

    fields.forEach((field) => {
      aggs[field] = {
        terms: {
          field: field === 'name' ? 'name.keyword' : field,
          size: field === 'tags' ? TAGS_AGG_SIZE : DEFAULT_AGG_SIZE,
        },
        ...(field === CREATED_BY_FIELD ? { aggs: CREATOR_SUB_AGGS } : {}),
      };
    });

    try {
      const aggsFilter = buildWorkflowFilters({
        space: { id: spaceId, includeGlobal: true },
        deleted: 'not_deleted',
        managed: options?.managedFilter ?? 'unmanaged',
      });
      if (options?.accessControlFilter) aggsFilter.must.push(options.accessControlFilter);
      const aggsResponse = await this.deps.workflowStorage.getClient().search({
        size: 0,
        track_total_hits: true,
        query: {
          bool: aggsFilter,
        },
        aggs,
      });

      const result: WorkflowAggsDto = {};
      const responseAggs = aggsResponse.aggregations ?? {};

      for (const field of Object.keys(aggs)) {
        const termsAggregation = (responseAggs as WorkflowAggsResponse)[field];
        if (termsAggregation && Array.isArray(termsAggregation.buckets)) {
          result[field] =
            field === CREATED_BY_FIELD
              ? await labelCreatorBuckets(this.deps, termsAggregation.buckets)
              : termsAggregation.buckets.map((bucket) => {
                  // Prefer `key_as_string` so non-string ES keys (booleans, numbers, dates)
                  // round-trip back to the matching schema values used by the workflow filters.
                  const key = bucket.key_as_string ?? String(bucket.key);
                  return {
                    label: key,
                    key,
                    doc_count: bucket.doc_count,
                  };
                });
        }
      }

      return result;
    } catch (error) {
      if (isIndexNotFoundError(error)) {
        return {};
      }
      throw error;
    }
  }

  private async getExecutionHistoryStats(
    spaceId: string,
    options?: {
      includeManagedExecutions?: boolean;
      accessControlFilter?: estypes.QueryDslQueryContainer;
    }
  ) {
    try {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const response = await this.deps.workflowExecutionsDataClient.search({
        size: 0,
        query: {
          bool: {
            must: [
              { range: { createdAt: { gte: thirtyDaysAgo.toISOString() } } },
              ...(options?.accessControlFilter ? [options.accessControlFilter] : []),
              { term: { spaceId } },
            ],
            ...(options?.includeManagedExecutions
              ? {}
              : { must_not: [{ term: { managed: true } }] }),
          },
        },
        aggs: {
          daily_stats: {
            date_histogram: {
              field: 'createdAt',
              calendar_interval: 'day',
              format: 'yyyy-MM-dd',
            },
            aggs: {
              completed: { filter: { term: { status: 'completed' } } },
              failed: { filter: { term: { status: 'failed' } } },
              cancelled: { filter: { term: { status: 'cancelled' } } },
            },
          },
        },
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const buckets = (response.aggregations as any)?.daily_stats?.buckets || [];

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return buckets.map((bucket: any) => ({
        date: bucket.key_as_string,
        timestamp: bucket.key,
        completed: bucket.completed.doc_count,
        failed: bucket.failed.doc_count,
        cancelled: bucket.cancelled.doc_count,
      }));
    } catch (error) {
      if (!isIndexNotFoundError(error)) {
        this.deps.logger.error('Failed to get execution history stats', { error: error as Error });
      } else {
        this.deps.logger.warn(
          `Executions index not found when fetching execution history stats: ${
            (error as Error).message
          }`
        );
      }
      return [];
    }
  }

  private async getRecentExecutionsForWorkflows(
    workflowIds: string[],
    spaceId: string
  ): Promise<Record<string, WorkflowExecutionHistoryModel[]>> {
    if (workflowIds.length === 0) {
      return {};
    }

    try {
      const response = await this.deps.workflowExecutionsDataClient.search({
        size: 0,
        query: {
          bool: {
            must: [
              { terms: { workflowId: workflowIds } },
              {
                bool: {
                  should: [
                    { term: { spaceId } },
                    { bool: { must_not: { exists: { field: 'spaceId' } } } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
        aggs: {
          workflows: {
            terms: {
              field: 'workflowId',
              size: workflowIds.length,
            },
            aggs: {
              recent_executions: {
                top_hits: {
                  size: 1,
                  sort: [{ finishedAt: { order: 'desc' } }],
                },
              },
            },
          },
        },
      });

      const result: Record<string, WorkflowExecutionHistoryModel[]> = {};

      if (response.aggregations?.workflows && 'buckets' in response.aggregations.workflows) {
        const buckets = response.aggregations.workflows.buckets as Array<{
          key: string;
          recent_executions: {
            hits: {
              hits: Array<{ _source: EsWorkflowExecution }>;
            };
          };
        }>;

        buckets.forEach((bucket) => {
          const workflowId = bucket.key;
          const hits = bucket.recent_executions.hits.hits;

          if (hits.length > 0) {
            const execution = hits[0]._source;
            result[workflowId] = [
              {
                id: execution.id,
                workflowId: execution.workflowId,
                workflowName: execution.workflowDefinition?.name || 'Unknown Workflow',
                status: execution.status,
                startedAt: execution.startedAt,
                finishedAt: execution.finishedAt || execution.startedAt,
                duration:
                  execution.finishedAt && execution.startedAt
                    ? new Date(execution.finishedAt).getTime() -
                      new Date(execution.startedAt).getTime()
                    : null,
              },
            ];
          }
        });
      }

      return result;
    } catch (error) {
      if (!isIndexNotFoundError(error)) {
        this.deps.logger.error(`Failed to fetch recent executions for workflows: ${error}`);
      }
      return {};
    }
  }
}
