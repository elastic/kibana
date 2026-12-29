/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, userProfileServiceMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID,
  CREATE_PROPOSAL_WORKFLOW_ID,
  getManagedWorkflowSelectorVisibilityContext,
  getManagedWorkflowSolutionVisibilityContext,
} from '@kbn/workflows/managed';
import { buildWorkflowFilters } from '@kbn/workflows/server';

import type { WorkflowSearchDeps } from './types';
import { CREATOR_SUB_AGGS } from './workflow_creator_labels';
import { WorkflowSearchService } from './workflow_search_service';
import type { WorkflowProperties } from '../storage/workflow_storage';

const makeSource = (overrides?: Partial<WorkflowProperties>): WorkflowProperties => ({
  name: 'Test Workflow',
  description: 'A test workflow',
  enabled: true,
  tags: [],
  triggerTypes: [],
  yaml: 'name: Test Workflow',
  definition: null,
  createdBy: 'user-1',
  lastUpdatedBy: 'user-1',
  spaceId: 'default',
  valid: true,
  deleted_at: null,
  created_at: '2024-01-01T00:00:00.000Z',
  updated_at: '2024-01-01T00:00:00.000Z',
  ...overrides,
});

const makeDeps = (): {
  deps: WorkflowSearchDeps;
  storageClient: { search: jest.Mock };
  esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  workflowExecutionsDataClient: { search: jest.Mock };
  logger: ReturnType<typeof loggerMock.create>;
  userProfile: ReturnType<typeof userProfileServiceMock.createStart>;
} => {
  const storageClient = { search: jest.fn() };
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const workflowExecutionsDataClient = { search: jest.fn() };
  const logger = loggerMock.create();
  const userProfile = userProfileServiceMock.createStart();
  return {
    deps: {
      logger,
      workflowStorage: { getClient: () => storageClient } as any,
      esClient,
      workflowExecutionsDataClient: workflowExecutionsDataClient as any,
      userProfile,
    },
    storageClient,
    esClient,
    workflowExecutionsDataClient,
    logger,
    userProfile,
  };
};

const hitWithSort = (id: string, sort: unknown[]) => ({
  _id: id,
  _source: makeSource({ name: id }),
  sort,
});

describe('WorkflowSearchService', () => {
  describe('getWorkflowsSubscribedToTrigger', () => {
    it('opens a PIT, returns mapped workflows, and closes the PIT', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      esClient.search.mockResolvedValue({
        hits: { hits: [hitWithSort('wf-1', ['ts', 1])] },
      } as any);

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowsSubscribedToTrigger('alert.trigger', 'default');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('wf-1');
      expect(esClient.openPointInTime).toHaveBeenCalledWith(
        expect.objectContaining({ keep_alive: '1m', ignore_unavailable: true })
      );
      expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-1' });
    });

    it('still closes the PIT and logs a warning when closePointInTime throws', async () => {
      const { deps, esClient, logger } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      esClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      esClient.closePointInTime.mockRejectedValue(new Error('close failed'));

      const service = new WorkflowSearchService(deps);
      await service.getWorkflowsSubscribedToTrigger('trigger', 'default');

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Failed to close PIT'));
    });

    it('filters the query on spaceId, enabled=true, and triggerTypes', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      esClient.search.mockResolvedValue({ hits: { hits: [] } } as any);

      const service = new WorkflowSearchService(deps);
      await service.getWorkflowsSubscribedToTrigger('alert.trigger', 'my-space');

      const searchArgs = esClient.search.mock.calls[0][0] as any;
      const must = searchArgs.query.bool.must;
      const expectedSpaceFilter = buildWorkflowFilters({
        space: { id: 'my-space', includeGlobal: true },
        deleted: 'not_deleted',
      });
      expect(must).toContainEqual(expectedSpaceFilter.must[0]);
      expect(must).toContainEqual({ term: { enabled: true } });
      expect(must).toContainEqual({ term: { triggerTypes: 'alert.trigger' } });
      expect(searchArgs.query.bool.must_not).toContainEqual({ exists: { field: 'deleted_at' } });
    });
  });

  describe('findWorkflowsCalling', () => {
    it('finds unindexed workflows by the indexing marker, since an empty list is not indexed', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      esClient.search.mockResolvedValue({ hits: { hits: [] } } as any);

      const service = new WorkflowSearchService(deps);
      await service.findWorkflowsCalling(['child'], 'default', { includeUnindexed: true });

      const searchArgs = esClient.search.mock.calls[0][0] as any;
      expect(searchArgs.query.bool.must).toContainEqual({
        bool: {
          should: [
            { terms: { calledWorkflowIds: ['child'] } },
            { bool: { must_not: [{ term: { calledWorkflowIdsIndexed: true } }] } },
          ],
          minimum_should_match: 1,
        },
      });
      expect(searchArgs.allow_partial_search_results).toBe(false);
    });

    it('fails rather than return some of the callers when there are too many to read', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      const fullPage = Array.from({ length: 1000 }, (_, index) => ({
        _id: `wf-${index}`,
        _source: { name: 'Caller', enabled: true, definition: {} },
        sort: [index],
      }));
      esClient.search.mockResolvedValue({ hits: { hits: fullPage } } as any);

      const service = new WorkflowSearchService(deps);

      await expect(service.findWorkflowsCalling(['child'], 'default', {})).rejects.toThrow(
        'found more workflows than it can read'
      );
      expect(esClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-1' });
    });

    it('returns whether each caller is managed, which decides what it can run', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      esClient.search.mockResolvedValue({
        hits: {
          hits: [
            { _id: 'a', _source: { name: 'A', enabled: true, definition: {}, managed: true } },
            { _id: 'b', _source: { name: 'B', enabled: true, definition: {} } },
          ],
        },
      } as any);

      const service = new WorkflowSearchService(deps);
      const callers = await service.findWorkflowsCalling(['child'], 'default', {});
      await service.findWorkflowsCalling(['child'], 'default', { managedFilter: 'unmanaged' });

      expect((esClient.search.mock.calls[0][0] as any)._source).toContain('managed');
      expect((esClient.search.mock.calls[0][0] as any).query.bool.must_not).not.toContainEqual({
        term: { managed: true },
      });
      expect((esClient.search.mock.calls[1][0] as any).query.bool.must_not).toContainEqual({
        term: { managed: true },
      });
      expect(callers.map(({ id, managed }) => [id, managed])).toEqual([
        ['a', true],
        ['b', false],
      ]);
    });

    it('returns whether a managed caller’s definition lets unmanaged workflows run it', async () => {
      const { deps, esClient } = makeDeps();
      esClient.openPointInTime.mockResolvedValue({ id: 'pit-1' } as any);
      const managedFrom = (originManagedWorkflowId: string) => ({
        name: originManagedWorkflowId,
        enabled: true,
        definition: {},
        managed: true,
        originManagedWorkflowId,
      });
      esClient.search.mockResolvedValue({
        hits: {
          hits: [
            { _id: 'bridge', _source: managedFrom(ALERTZERO_CREATE_PROPOSAL_WORKFLOW_ID) },
            { _id: 'gate', _source: managedFrom(CREATE_PROPOSAL_WORKFLOW_ID) },
          ],
        },
      } as any);

      const service = new WorkflowSearchService(deps);
      const callers = await service.findWorkflowsCalling(['child'], 'default', {});

      expect((esClient.search.mock.calls[0][0] as any)._source).toContain(
        'originManagedWorkflowId'
      );
      expect(callers.map(({ id, callableFromUnmanaged }) => [id, callableFromUnmanaged])).toEqual([
        ['bridge', true],
        ['gate', false],
      ]);
    });
  });

  describe('getWorkflows', () => {
    it('returns a page with total, page, size, and mapped results', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        hits: {
          total: { value: 2 },
          hits: [
            { _id: 'a', _source: makeSource({ name: 'a' }) },
            { _id: 'b', _source: makeSource({ name: 'b' }) },
          ],
        },
      });

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflows({ size: 10, page: 1 } as any, 'default');

      expect(result.page).toBe(1);
      expect(result.size).toBe(10);
      expect(result.total).toBe(2);
      expect(result.results.map((w) => w.id)).toEqual(['a', 'b']);
    });

    it('threads enabled, tags, and createdBy filters plus free-text query into the must clauses', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows(
        {
          size: 20,
          page: 2,
          enabled: [true],
          tags: ['prod'],
          createdBy: ['alice'],
          query: 'orders',
        } as any,
        'default'
      );

      const call = storageClient.search.mock.calls[0][0];
      expect(call.size).toBe(20);
      expect(call.from).toBe(20);
      expect(call.query.bool.must).toContainEqual({ terms: { enabled: [true] } });
      expect(call.query.bool.must).toContainEqual({ terms: { tags: ['prod'] } });
      expect(call.query.bool.must).toContainEqual({ terms: { createdBy: ['alice'] } });
      // Text search clause injected under the `query` branch — assert one of the multi_match-style
      // clauses landed on `must` without pinning to a brittle shape.
      expect(call.query.bool.must.length).toBeGreaterThanOrEqual(4);
    });

    it('sorts by relevance first when a query is set without a sort field', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows({ size: 20, page: 1, query: 'orders' }, 'default');

      expect(storageClient.search.mock.calls[0][0].sort).toEqual([
        '_score',
        { updated_at: { order: 'desc' } },
      ]);
    });

    it('keeps the explicit sort field when a query is set', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows(
        { size: 20, page: 1, query: 'orders', sortField: 'name', sortOrder: 'asc' },
        'default'
      );

      expect(storageClient.search.mock.calls[0][0].sort).toEqual([
        { 'name.keyword': { order: 'asc' } },
        { updated_at: { order: 'desc' } },
      ]);
    });

    it('keeps unmanaged workflows and filters managed workflows by selector availability', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows(
        {
          size: 20,
          page: 1,
          managedFilter: 'all',
          visibilityContext: [getManagedWorkflowSelectorVisibilityContext('rule_action')],
        },
        'default'
      );

      const call = storageClient.search.mock.calls[0][0];
      expect(call.query.bool.must).toContainEqual({
        bool: {
          should: [
            { bool: { must_not: [{ term: { managed: true } }] } },
            {
              terms: {
                managedVisibilityContexts: [
                  getManagedWorkflowSelectorVisibilityContext('rule_action'),
                ],
              },
            },
          ],
          minimum_should_match: 1,
        },
      });
    });

    it('keeps unmanaged workflows and filters managed workflows by multiple visibility contexts', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });
      const visibilityContext = [
        getManagedWorkflowSelectorVisibilityContext('rule_action'),
        getManagedWorkflowSolutionVisibilityContext('security'),
      ];

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows(
        {
          size: 20,
          page: 1,
          managedFilter: 'all',
          visibilityContext,
        },
        'default'
      );

      const call = storageClient.search.mock.calls[0][0];
      expect(call.query.bool.must).toContainEqual({
        bool: {
          should: [
            { bool: { must_not: [{ term: { managed: true } }] } },
            {
              terms: {
                managedVisibilityContexts: visibilityContext,
              },
            },
          ],
          minimum_should_match: 1,
        },
      });
    });

    it('skips execution-history fetch when there are no workflows on the page', async () => {
      const { deps, storageClient, workflowExecutionsDataClient } = makeDeps();
      storageClient.search.mockResolvedValue({ hits: { total: { value: 0 }, hits: [] } });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflows({ size: 10, page: 1 } as any, 'default', {
        includeExecutionHistory: true,
      });

      expect(workflowExecutionsDataClient.search).not.toHaveBeenCalled();
    });

    it('attaches recent-execution history when includeExecutionHistory is true', async () => {
      const { deps, storageClient, workflowExecutionsDataClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        hits: {
          total: { value: 1 },
          hits: [{ _id: 'wf-1', _source: makeSource({ name: 'wf-1' }) }],
        },
      });
      workflowExecutionsDataClient.search.mockResolvedValue({
        aggregations: {
          workflows: {
            buckets: [
              {
                key: 'wf-1',
                recent_executions: {
                  hits: {
                    hits: [
                      {
                        _source: {
                          id: 'exec-1',
                          workflowId: 'wf-1',
                          status: 'completed',
                          startedAt: '2024-01-01T00:00:00.000Z',
                          finishedAt: '2024-01-01T00:00:05.000Z',
                          workflowDefinition: { name: 'wf-1' },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      } as any);

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflows({ size: 10, page: 1 } as any, 'default', {
        includeExecutionHistory: true,
      });

      expect(result.results[0].history).toHaveLength(1);
      expect(result.results[0].history?.[0]).toMatchObject({
        id: 'exec-1',
        status: 'completed',
        duration: 5000,
      });
    });

    it('omits recent-execution history for managed workflows without managed execution access', async () => {
      const { deps, storageClient, workflowExecutionsDataClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        hits: {
          total: { value: 1 },
          hits: [{ _id: 'managed-wf', _source: makeSource({ name: 'managed-wf', managed: true }) }],
        },
      });

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflows({ size: 10, page: 1 } as any, 'default', {
        includeExecutionHistory: true,
        includeManagedExecutionHistory: false,
      });

      expect(workflowExecutionsDataClient.search).not.toHaveBeenCalled();
      expect(result.results[0].history).toEqual([]);
    });
  });

  describe('getWorkflowStats', () => {
    it('returns enabled/disabled counts from aggregation buckets', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          enabled_count: { doc_count: 7 },
          disabled_count: { doc_count: 3 },
        },
      });

      const service = new WorkflowSearchService(deps);
      const stats = await service.getWorkflowStats('default');

      expect(stats.workflows).toEqual({ enabled: 7, disabled: 3 });
      expect(stats.executions).toBeUndefined();
    });

    it('includes execution history stats when includeExecutionStats=true', async () => {
      const { deps, storageClient, workflowExecutionsDataClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          enabled_count: { doc_count: 1 },
          disabled_count: { doc_count: 0 },
        },
      });
      workflowExecutionsDataClient.search.mockResolvedValue({
        aggregations: {
          daily_stats: {
            buckets: [
              {
                key: 1_704_067_200_000,
                key_as_string: '2024-01-01',
                completed: { doc_count: 2 },
                failed: { doc_count: 1 },
                cancelled: { doc_count: 0 },
              },
            ],
          },
        },
      } as any);

      const service = new WorkflowSearchService(deps);
      const stats = await service.getWorkflowStats('default', { includeExecutionStats: true });

      expect(stats.executions).toEqual([
        {
          date: '2024-01-01',
          timestamp: 1_704_067_200_000,
          completed: 2,
          failed: 1,
          cancelled: 0,
        },
      ]);
      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              must: expect.any(Array),
              must_not: [{ term: { managed: true } }],
            },
          },
        })
      );
    });

    it('includes managed executions in history stats when includeManagedExecutionStats=true', async () => {
      const { deps, storageClient, workflowExecutionsDataClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          enabled_count: { doc_count: 1 },
          disabled_count: { doc_count: 0 },
        },
      });
      workflowExecutionsDataClient.search.mockResolvedValue({
        aggregations: {
          daily_stats: {
            buckets: [],
          },
        },
      } as any);

      const service = new WorkflowSearchService(deps);
      await service.getWorkflowStats('default', {
        includeExecutionStats: true,
        includeManagedExecutionStats: true,
      });

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              must: expect.any(Array),
            },
          },
        })
      );
      const executionStatsQuery = workflowExecutionsDataClient.search.mock.calls[0]?.[0]?.query;
      expect(executionStatsQuery?.bool?.must_not).toBeUndefined();
    });

    it('returns an empty execution-history array when the executions index is missing', async () => {
      const { deps, storageClient, workflowExecutionsDataClient, logger } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          enabled_count: { doc_count: 0 },
          disabled_count: { doc_count: 0 },
        },
      });
      workflowExecutionsDataClient.search.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception', reason: 'missing index' } },
          headers: {},
          warnings: [],
          meta: {} as any,
        })
      );

      const service = new WorkflowSearchService(deps);
      const stats = await service.getWorkflowStats('default', { includeExecutionStats: true });

      expect(stats.executions).toEqual([]);
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('getWorkflowAggs', () => {
    it('maps requested fields into terms aggs and converts buckets into label/key/doc_count items', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          name: {
            buckets: [
              { key: 'First', key_as_string: 'First', doc_count: 2 },
              { key: 'Second', key_as_string: 'Second', doc_count: 1 },
            ],
          },
          enabled: {
            buckets: [{ key: 1, key_as_string: 'true', doc_count: 3 }],
          },
        },
      });

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowAggs(['name', 'enabled'], 'default');

      expect(result.name).toEqual([
        { label: 'First', key: 'First', doc_count: 2 },
        { label: 'Second', key: 'Second', doc_count: 1 },
      ]);
      expect(result.enabled).toEqual([{ label: 'true', key: 'true', doc_count: 3 }]);

      const requestedAggs = storageClient.search.mock.calls[0][0].aggs;
      // name → name.keyword, other fields pass through verbatim
      expect(requestedAggs.name.terms.field).toBe('name.keyword');
      expect(requestedAggs.enabled.terms.field).toBe('enabled');

      const expectedDefaultFilter = buildWorkflowFilters({
        space: { id: 'default', includeGlobal: true },
        deleted: 'not_deleted',
        managed: 'unmanaged',
      });
      expect(storageClient.search.mock.calls[0][0].query.bool).toEqual(expectedDefaultFilter);
    });

    it('requests more buckets for tags than for other fields', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ aggregations: {} });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflowAggs(['tags', 'enabled'], 'default');

      const requestedAggs = storageClient.search.mock.calls[0][0].aggs;
      expect(requestedAggs.tags.terms.size).toBe(1000);
      expect(requestedAggs.enabled.terms.size).toBe(100);
    });

    it('requests the owner of each creator and labels createdBy buckets with their name', async () => {
      const { deps, storageClient, userProfile } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          createdBy: {
            buckets: [
              { key: '1142639743', doc_count: 2, owner_id: { buckets: [{ key: 'u_jane' }] } },
            ],
          },
        },
      });
      userProfile.bulkGet.mockResolvedValue([
        {
          uid: 'u_jane',
          enabled: true,
          data: {},
          user: { username: '1142639743', full_name: 'Jane Doe' },
        },
      ]);

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowAggs(['createdBy'], 'default');

      expect(storageClient.search.mock.calls[0][0].aggs.createdBy.aggs).toEqual(CREATOR_SUB_AGGS);
      expect(result.createdBy).toStrictEqual([
        { key: '1142639743', label: 'Jane Doe', doc_count: 2 },
      ]);
    });

    it('labels creators once when createdBy is requested more than once', async () => {
      const { deps, storageClient, userProfile } = makeDeps();
      storageClient.search.mockResolvedValue({
        aggregations: {
          createdBy: {
            buckets: [
              { key: '1142639743', doc_count: 1, owner_id: { buckets: [{ key: 'u_jane' }] } },
            ],
          },
        },
      });
      userProfile.bulkGet.mockResolvedValue([]);

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowAggs(['createdBy', 'createdBy'], 'default');

      expect(userProfile.bulkGet).toHaveBeenCalledTimes(1);
      expect(Object.keys(result)).toEqual(['createdBy']);
    });

    it('passes managed filter into the aggregation query', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({ aggregations: {} });

      const service = new WorkflowSearchService(deps);
      await service.getWorkflowAggs(['tags'], 'default', { managedFilter: 'all' });

      const expectedFilter = buildWorkflowFilters({
        space: { id: 'default', includeGlobal: true },
        deleted: 'not_deleted',
        managed: 'all',
      });
      expect(storageClient.search.mock.calls[0][0].query.bool).toEqual(expectedFilter);
    });

    it('returns an empty response when the workflow index is missing', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception', reason: 'missing index' } },
          headers: {},
          warnings: [],
          meta: {} as any,
        })
      );

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowAggs(['tags'], 'default');

      expect(result).toEqual({});
    });

    it('returns an empty response when Elasticsearch omits aggregations', async () => {
      const { deps, storageClient } = makeDeps();
      storageClient.search.mockResolvedValue({});

      const service = new WorkflowSearchService(deps);
      const result = await service.getWorkflowAggs(['enabled'], 'default');

      expect(result).toEqual({});
    });
  });
});
