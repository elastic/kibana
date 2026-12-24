/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import {
  ExecutionStatus,
  ExecutionType,
  HITL_TOKEN_EXPIRES_AT_INPUT_FIELD,
  HITL_TOKEN_HASH_INPUT_FIELD,
} from '@kbn/workflows';
import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import { WORKFLOW_RUN_NAME_FILTER_MAX_LENGTH } from '@kbn/workflows/common/constants';
import type {
  IWorkflowLogsQueryService,
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from '@kbn/workflows-execution-engine/server';
import {
  createMockGetExecutionsByIdsResponse,
  createMockStepDataClient,
  createMockWorkflowDataClient,
} from '@kbn/workflows-execution-engine/server/mocks';

import type { HitlStepClaim } from './mark_step_as_responded_updater';
import { WorkflowExecutionQueryService } from './workflow_execution_query_service';
import { WORKFLOWS_EXECUTIONS_INDEX, WORKFLOWS_STEP_EXECUTIONS_INDEX } from '../../common';
import {
  buildUnmanagedWorkflowExecutionsFilter,
  buildWorkflowExecutionsSpaceFilter,
} from '../api/lib/build_workflow_executions_search_query';
import { NAMED_EXECUTION_AGGREGATION } from '../api/lib/search_workflow_executions';

describe('WorkflowExecutionQueryService', () => {
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let mockWorkflowDataClient: jest.Mocked<WorkflowExecutionsDataClient>;
  let mockStepDataClient: jest.Mocked<StepExecutionsDataClient>;
  let mockLogger: ReturnType<typeof loggerMock.create>;
  let mockEventLoggerService: jest.Mocked<IWorkflowLogsQueryService>;
  let service: WorkflowExecutionQueryService;
  let mockExecutionsIoDataClient: {
    getByIds: jest.Mock;
    bulkCreate: jest.Mock;
  };

  beforeEach(() => {
    mockEsClient = {
      search: jest.fn(),
      get: jest.fn(),
      mget: jest.fn(),
      update: jest.fn(),
    } as any;
    mockWorkflowDataClient = {
      ...createMockWorkflowDataClient(),
      search: jest.fn((request) =>
        mockEsClient.search({ index: WORKFLOWS_EXECUTIONS_INDEX, ...request })
      ),
    };
    mockStepDataClient = {
      ...createMockStepDataClient(),
      search: jest.fn((request) =>
        mockEsClient.search({ index: WORKFLOWS_STEP_EXECUTIONS_INDEX, ...request })
      ),
    };
    mockLogger = loggerMock.create();
    mockEventLoggerService = {
      getExecutionLogs: jest.fn().mockResolvedValue({ results: [], total: 0 }),
      getStepLogs: jest.fn().mockResolvedValue({ results: [], total: 0 }),
    } as any;

    mockExecutionsIoDataClient = {
      getByIds: jest.fn().mockResolvedValue({ items: [], missing: [] }),
      bulkCreate: jest.fn().mockResolvedValue({ items: [], errors: false }),
    };
    service = new WorkflowExecutionQueryService({
      logger: mockLogger,
      esClient: mockEsClient,
      workflowExecutionsDataClient: mockWorkflowDataClient,
      stepExecutionsDataClient: mockStepDataClient,
      executionsIoDataClient: mockExecutionsIoDataClient,
      workflowEventLoggerService: mockEventLoggerService,
    });
  });

  describe('getWorkflowExecutions', () => {
    const emptyResponse: SearchResponse = {
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: { hits: [], total: { value: 0, relation: 'eq' } },
    };

    it.each(['getWorkflowExecutions', 'searchExecutionsView'] as const)(
      '%s combines starter, exact profile UID and mode filters',
      async (method) => {
        mockEsClient.search.mockResolvedValue(emptyResponse);
        await service[method](
          { executedBy: ['bob'], ranAsProfileUid: 'u_alice', runAsMode: 'owner' },
          'my-space'
        );
        expect(mockWorkflowDataClient.search.mock.calls[0][0].query?.bool?.must).toEqual(
          expect.arrayContaining([
            { terms: { executedBy: ['bob'] } },
            { term: { 'effectiveIdentity.profileUid': 'u_alice' } },
            { term: { 'effectiveIdentity.mode': 'owner' } },
          ])
        );
      }
    );

    it('matches direct and inherited accounts by type and ID, not user mode', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse);
      await service.getWorkflowExecutions(
        { ranAsServiceAccountId: 'kibana/reader', runAsMode: 'service_account' },
        'my-space'
      );
      expect(mockWorkflowDataClient.search.mock.calls[0][0].query?.bool?.must).toEqual(
        expect.arrayContaining([
          { term: { 'effectiveIdentity.type': 'service_account' } },
          { term: { 'effectiveIdentity.id': 'kibana/reader' } },
        ])
      );
    });

    it('builds query with workflowId and spaceId filter', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1' }, 'my-space');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must[0]).toEqual({ term: { workflowId: 'wf-1' } });
      // spaceId with backward compat should clause
      expect(must[1].bool.should).toHaveLength(2);
      expect(must[1].bool.should[0]).toEqual({ term: { spaceId: 'my-space' } });
    });

    it.each([
      [true, true],
      [false, false],
      [undefined, false],
    ])(
      'leaves out managed executions only when excludeManagedExecutions is set (%s)',
      async (excludeManagedExecutions, expectFilter) => {
        mockEsClient.search.mockResolvedValue(emptyResponse as any);

        await service.getWorkflowExecutions({ excludeManagedExecutions }, 'my-space');

        const call = mockEsClient.search.mock.calls[0][0] as any;
        const containsFilter = call.query.bool.must.some(
          (clause: unknown) =>
            JSON.stringify(clause) === JSON.stringify(buildUnmanagedWorkflowExecutionsFilter())
        );
        expect(containsFilter).toBe(expectFilter);
      }
    );

    it('filters by workflowUid instead of workflowId when the current document uid is set', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', workflowUid: 'uid-current' },
        'my-space'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must[0]).toEqual({ term: { workflowUid: 'uid-current' } });
      expect(JSON.stringify(must)).not.toContain('workflowId');
    });

    it('can return the latest workflow-level execution per workflow ID', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.searchExecutionsView(
        {
          query: { terms: { workflowId: ['wf-1', 'wf-2'] } },
          includeManagedExecutions: true,
          collapse: 'workflowId',
          sortField: 'startedAt',
          sortOrder: 'desc',
          size: 2,
        },
        'my-space'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(JSON.stringify(call.query)).not.toContain('workflowUid');
      expect(call.query.bool.must).toContainEqual({ terms: { workflowId: ['wf-1', 'wf-2'] } });
      expect(call.query.bool.must_not).toContainEqual({ exists: { field: 'stepId' } });
      expect(call.collapse).toEqual({ field: 'workflowId' });
      expect(call.sort).toEqual([{ startedAt: { order: 'desc' } }, { id: 'desc' }]);
      expect(call.size).toBe(2);
    });

    it('hides the previous document runs from the editor and keeps them in the global list', async () => {
      const executions = [
        executionDocument('run-previous', 'wf-1', 'uid-previous'),
        executionDocument('run-current', 'wf-1', 'uid-current'),
        executionDocument('run-other', 'wf-2', 'uid-other'),
      ];
      mockEsClient.search.mockImplementation(async (request) => {
        const query = request?.query;
        if (!query) {
          throw new Error('search was called without a query');
        }
        const matched = executions.filter((execution) => matchesExecutionQuery(execution, query));
        return {
          hits: {
            hits: matched.map((execution) => ({ _id: execution.id, _source: execution })),
            total: { value: matched.length },
          },
        } as any;
      });

      const editor = await service.getWorkflowExecutions(
        { workflowId: 'wf-1', workflowUid: 'uid-current' },
        'my-space'
      );
      const global = await service.searchExecutionsView(
        { query: { term: { workflowId: 'wf-1' } }, includeManagedExecutions: true },
        'my-space'
      );

      expect(editor.results.map((execution) => execution.id)).toEqual(['run-current']);
      expect(global.results.map((execution) => execution.id)).toEqual([
        'run-previous',
        'run-current',
      ]);
    });

    it('adds status filter when statuses provided', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', statuses: ['completed', 'failed'] as any },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must).toContainEqual({ terms: { status: ['completed', 'failed'] } });
    });

    it('adds isTestRun filter for test execution type', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', executionTypes: [ExecutionType.TEST] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must).toContainEqual({ term: { isTestRun: true } });
    });

    it('adds non-test-run filter for production execution type', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', executionTypes: [ExecutionType.PRODUCTION] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      // Should include both false and not-exists for backward compat
      const isTestRunFilter = must.find(
        (clause: any) => clause.bool?.should?.[0]?.term?.isTestRun === false
      );
      expect(isTestRunFilter).toBeDefined();
      expect(isTestRunFilter.bool.should).toHaveLength(2);
    });

    it('adds executedBy filter', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', executedBy: ['user1', 'user2'] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must).toContainEqual({ terms: { executedBy: ['user1', 'user2'] } });
    });

    it('adds concurrencyGroupKey filter', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', concurrencyGroupKey: 'streams-ki-onboarding-my-stream' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must).toContainEqual({
        term: { concurrencyGroupKey: 'streams-ki-onboarding-my-stream' },
      });
    });

    it.each([
      [' production ', '*production*'],
      ['release*?', '*release\\*\\?*'],
      ['folder\\name', '*folder\\\\name*'],
    ])('filters execution names using literal text: %s', async (runName, value) => {
      mockWorkflowDataClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
      });

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', statuses: [ExecutionStatus.COMPLETED], runName },
        'default'
      );

      expect(mockWorkflowDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              must: expect.arrayContaining([
                { term: { workflowId: 'wf-1' } },
                { terms: { status: [ExecutionStatus.COMPLETED] } },
                { wildcard: { runName: { value, case_insensitive: true } } },
              ]),
            },
          },
        })
      );
    });

    it('uses only a wildcard query for the longest name filter', async () => {
      mockWorkflowDataClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
      });
      const runName = 'B'.repeat(WORKFLOW_RUN_NAME_FILTER_MAX_LENGTH);

      await service.getWorkflowExecutions({ workflowId: 'wf-1', runName }, 'default');

      const must = mockWorkflowDataClient.search.mock.calls[0][0]?.query?.bool?.must;
      expect(must).toContainEqual({
        wildcard: { runName: { value: `*${runName}*`, case_insensitive: true } },
      });
      expect(must).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ script: expect.anything() })])
      );
    });

    it('reports a named execution outside the current filters and page', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 50, relation: 'eq' } },
        aggregations: {
          [NAMED_EXECUTION_AGGREGATION]: { doc_count: 50, matching: { doc_count: 1 } },
        },
      } as any);

      const accessControlFilter = { term: { executedBy: 'allowed-user' } };
      const result = await service.getWorkflowExecutions(
        {
          workflowId: 'wf-1',
          statuses: [ExecutionStatus.FAILED],
          executionTypes: [ExecutionType.TEST],
          executedBy: ['user-1'],
          accessControlFilter,
          size: 50,
        },
        'default'
      );

      const aggs = mockEsClient.search.mock.calls[0][0]?.aggs as {
        namedExecutions: { aggs: { matching: { filter: { bool: { must: unknown[] } } } } };
      };
      expect(aggs[NAMED_EXECUTION_AGGREGATION].aggs.matching.filter.bool.must).toEqual([
        { term: { workflowId: 'wf-1' } },
        buildWorkflowExecutionsSpaceFilter('default'),
        accessControlFilter,
        { wildcard: { runName: { value: '?*' } } },
      ]);
      expect(result.hasNamedExecution).toBe(true);
      expect(result.results).toEqual([]);
    });

    it('checks named executions for the current document, not the reused workflow id', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        aggregations: {
          [NAMED_EXECUTION_AGGREGATION]: { doc_count: 0, matching: { doc_count: 1 } },
        },
      } as any);

      const result = await service.getWorkflowExecutions(
        { workflowId: 'wf-1', workflowUid: 'uid-current' },
        'my-space'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const namedMust = call.aggs[NAMED_EXECUTION_AGGREGATION].aggs.matching.filter.bool.must;
      expect(namedMust[0]).toEqual({ term: { workflowUid: 'uid-current' } });
      expect(JSON.stringify(namedMust)).not.toContain('workflowId');
      expect(result.hasNamedExecution).toBe(true);
    });

    it('counts named executions across the workflow, ignoring date range and other list filters', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        aggregations: {
          [NAMED_EXECUTION_AGGREGATION]: { doc_count: 0, matching: { doc_count: 1 } },
        },
      } as any);

      const startedAt = {
        gte: '2026-01-01T00:00:00.000Z',
        lte: '2026-01-31T00:00:00.000Z',
      };
      const finishedAt = {
        gte: '2026-02-01T00:00:00.000Z',
        lte: '2026-02-28T00:00:00.000Z',
      };
      const result = await service.getWorkflowExecutions(
        {
          workflowId: 'wf-1',
          statuses: [ExecutionStatus.FAILED],
          executionTypes: [ExecutionType.TEST],
          executedBy: ['user-1'],
          runName: 'deploy',
          concurrencyGroupKey: 'group-1',
          omitStepRuns: true,
          startedAfter: startedAt.gte,
          startedBefore: startedAt.lte,
          finishedAfter: finishedAt.gte,
          finishedBefore: finishedAt.lte,
        },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const listFilters = call.query.bool.must;
      expect(listFilters).toEqual(
        expect.arrayContaining([
          { terms: { status: [ExecutionStatus.FAILED] } },
          { term: { isTestRun: true } },
          { terms: { executedBy: ['user-1'] } },
          { wildcard: { runName: { value: '*deploy*', case_insensitive: true } } },
          { term: { concurrencyGroupKey: 'group-1' } },
          { bool: { must_not: { exists: { field: 'stepId' } } } },
          { range: { startedAt } },
          { range: { finishedAt } },
        ])
      );

      expect(call.aggs[NAMED_EXECUTION_AGGREGATION]).toEqual({
        global: {},
        aggs: {
          matching: {
            filter: {
              bool: {
                must: [
                  { term: { workflowId: 'wf-1' } },
                  buildWorkflowExecutionsSpaceFilter('default'),
                  { wildcard: { runName: { value: '?*' } } },
                ],
                must_not: [{ term: { deleted: true } }],
              },
            },
          },
        },
      });
      expect(result.hasNamedExecution).toBe(true);
      expect(result.results).toEqual([]);
    });

    it('does not check named executions again on a later page', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 50, relation: 'eq' } },
      } as any);

      const result = await service.getWorkflowExecutions(
        { workflowId: 'wf-1', searchAfter: ['2024-01-01T00:00:00.000Z', 'exec-1'] },
        'default'
      );

      expect(mockEsClient.search.mock.calls[0][0]).not.toHaveProperty('aggs');
      expect(result.hasNamedExecution).toBeUndefined();
    });

    it('reports that no execution of the workflow has a name', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 50, relation: 'eq' } },
        aggregations: {
          [NAMED_EXECUTION_AGGREGATION]: { doc_count: 50, matching: { doc_count: 0 } },
        },
      } as any);

      const result = await service.getWorkflowExecutions({ workflowId: 'wf-1' }, 'default');

      expect(result.hasNamedExecution).toBe(false);
    });

    it('does not add a name filter for blank input', async () => {
      mockWorkflowDataClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
      });

      await service.getWorkflowExecutions({ workflowId: 'wf-1', runName: '   ' }, 'default');

      expect(mockWorkflowDataClient.search.mock.calls[0][0]?.query?.bool?.must).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ wildcard: expect.anything() })])
      );
    });

    it('adds collapse while preserving other filters', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', statuses: ['running'] as any, collapse: 'concurrencyGroupKey' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.collapse).toEqual({ field: 'concurrencyGroupKey' });
      expect(call.query.bool.must).toContainEqual({ terms: { status: ['running'] } });
    });

    it('adds omitStepRuns filter', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1', omitStepRuns: true }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      const stepIdFilter = must.find(
        (clause: any) => clause.bool?.must_not?.exists?.field === 'stepId'
      );
      expect(stepIdFilter).toBeDefined();
    });

    it('adds startedAt range filter when startedAfter and startedBefore are provided', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', startedAfter: 'now-1w', startedBefore: 'now' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      const rangeClause = must.find((clause: any) => clause.range?.startedAt);
      expect(rangeClause).toBeDefined();
      expect(rangeClause.range.startedAt.gte).toMatch(/^\d{4}-/);
      expect(rangeClause.range.startedAt.lte).toMatch(/^\d{4}-/);
    });

    it('adds finishedAt range filter (datemath) when finishedAfter and finishedBefore are provided', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', finishedAfter: 'now-1w', finishedBefore: 'now' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      const rangeClause = must.find((clause: any) => clause.range?.finishedAt);
      expect(rangeClause).toBeDefined();
      expect(rangeClause.range.finishedAt.gte).toMatch(/^\d{4}-/);
      expect(rangeClause.range.finishedAt.lte).toMatch(/^\d{4}-/);
    });

    it('adds finishedAt range filter when finish bounds are absolute ISO timestamps', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        {
          workflowId: 'wf-1',
          finishedAfter: '2026-05-01T00:00:00.000Z',
          finishedBefore: '2026-05-14T00:00:00.000Z',
        },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must).toContainEqual({
        range: {
          finishedAt: {
            gte: '2026-05-01T00:00:00.000Z',
            lte: '2026-05-14T00:00:00.000Z',
          },
        },
      });
    });

    it('does not add startedAt or finishedAt range when time bounds are omitted', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1' }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      const must = call.query.bool.must;
      expect(must.some((clause: any) => clause.range?.startedAt)).toBe(false);
      expect(must.some((clause: any) => clause.range?.finishedAt)).toBe(false);
    });

    it('uses createdAt desc as the default sort', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1' }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.sort).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('uses explicit execution sort when provided', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions(
        { workflowId: 'wf-1', sortField: 'finishedAt', sortOrder: 'desc' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.sort).toEqual([{ finishedAt: { order: 'desc' } }, { id: 'desc' }]);
    });

    it('uses default page size and page 1 when not specified', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1' }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.size).toBe(100);
      expect(call.from).toBe(0);
    });

    it('calculates correct offset for page 3 with size 20', async () => {
      mockEsClient.search.mockResolvedValue(emptyResponse as any);

      await service.getWorkflowExecutions({ workflowId: 'wf-1', page: 3, size: 20 }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.size).toBe(20);
      expect(call.from).toBe(40);
    });
  });

  describe('getWorkflowExecutionStatusCounts', () => {
    it('aggregates per workflow and status within the space and time range, excluding step runs', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: {
          byWorkflow: {
            buckets: [
              {
                key: 'wf-1',
                byStatus: {
                  buckets: [
                    { key: 'completed', doc_count: 150 },
                    { key: 'failed', doc_count: 3 },
                  ],
                },
              },
            ],
          },
        },
      } as any);

      const counts = await service.getWorkflowExecutionStatusCounts(
        { workflowIds: ['wf-1', 'wf-2'], startedAfter: '2026-01-01T00:00:00.000Z' },
        'my-space'
      );

      expect(counts).toEqual({ 'wf-1': { completed: 150, failed: 3 } });
      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.size).toBe(0);
      expect(call.query.bool.must[0]).toEqual({ terms: { workflowId: ['wf-1', 'wf-2'] } });
      expect(call.query.bool.must[1]).toEqual(buildWorkflowExecutionsSpaceFilter('my-space'));
      expect(call.query.bool.must[2].range.startedAt.gte).toBe('2026-01-01T00:00:00.000Z');
      expect(call.query.bool.must_not).toEqual([{ exists: { field: 'stepId' } }]);
      expect(call.aggs.byWorkflow.terms).toEqual({ field: 'workflowId', size: 2 });
    });

    it('restricts counts to the given execution ids', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);

      await service.getWorkflowExecutionStatusCounts(
        { workflowIds: ['wf-1'], executionIds: ['e1', 'e2'] },
        's'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must).toContainEqual({ terms: { id: ['e1', 'e2'] } });
    });

    it('returns no counts without querying when no workflow ids are given', async () => {
      await expect(
        service.getWorkflowExecutionStatusCounts({ workflowIds: [] }, 's')
      ).resolves.toEqual({});
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns no counts when the executions index does not exist', async () => {
      mockEsClient.search.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
          headers: {},
          meta: {} as any,
          warnings: [],
        })
      );

      await expect(
        service.getWorkflowExecutionStatusCounts({ workflowIds: ['wf-1'] }, 's')
      ).resolves.toEqual({});
    });
  });

  describe('getDescendantExecutionStatusCounts', () => {
    it('aggregates the runs below each given execution by status, in one search', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [] },
        aggregations: {
          byAncestor: {
            buckets: [
              {
                key: 'root',
                byStatus: { buckets: [{ key: 'waiting_for_input', doc_count: 2 }] },
              },
            ],
          },
        },
      } as any);
      const accessControlFilter = { bool: { must_not: [{ terms: { workflowId: ['hidden'] } }] } };

      const counts = await service.getDescendantExecutionStatusCounts(
        {
          executionIds: ['root', 'other', 'root'],
          statuses: [ExecutionStatus.WAITING_FOR_INPUT],
          accessControlFilter,
        },
        'my-space'
      );

      expect(counts).toEqual({ root: { waiting_for_input: 2 } });
      expect(mockEsClient.search).toHaveBeenCalledTimes(1);
      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.size).toBe(0);
      expect(call.query.bool.must).toEqual([
        { terms: { 'executionChain.executionId': ['root', 'other'] } },
        buildWorkflowExecutionsSpaceFilter('my-space'),
        accessControlFilter,
        { terms: { status: [ExecutionStatus.WAITING_FOR_INPUT] } },
      ]);
      expect(call.query.bool.must_not).toEqual([{ exists: { field: 'stepId' } }]);
      expect(call.aggs.byAncestor.terms).toEqual({
        field: 'executionChain.executionId',
        include: ['root', 'other'],
        size: 2,
      });
    });

    it('counts every status when none is given', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);

      await expect(
        service.getDescendantExecutionStatusCounts({ executionIds: ['root'] }, 's')
      ).resolves.toEqual({});

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must).toEqual([
        { terms: { 'executionChain.executionId': ['root'] } },
        buildWorkflowExecutionsSpaceFilter('s'),
      ]);
    });

    it('returns no counts without querying when no execution ids are given', async () => {
      await expect(
        service.getDescendantExecutionStatusCounts({ executionIds: [] }, 's')
      ).resolves.toEqual({});
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('returns no counts when the executions index does not exist', async () => {
      mockEsClient.search.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
          headers: {},
          meta: {} as any,
          warnings: [],
        })
      );

      await expect(
        service.getDescendantExecutionStatusCounts({ executionIds: ['root'] }, 's')
      ).resolves.toEqual({});
    });

    it('rethrows any other search failure', async () => {
      mockEsClient.search.mockRejectedValue(new Error('boom'));

      await expect(
        service.getDescendantExecutionStatusCounts({ executionIds: ['root'] }, 's')
      ).rejects.toThrow('boom');
    });
  });

  describe('searchStepExecutions', () => {
    it('excludes input and output when not requested', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        { workflowId: 'wf-1', includeInput: false, includeOutput: false },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call._source?.excludes ?? call.source_excludes).toEqual(
        expect.arrayContaining(['input', 'output'])
      );
    });

    it('loads step metadata only and fills output from the IO client when requested', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'step-1',
              _source: {
                id: 'step-1',
                outputId: 'output:step-1',
                inputId: 'input:step-1',
              },
            },
          ],
          total: { value: 1 },
        },
      } as any);
      mockExecutionsIoDataClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: 'output:step-1',
              executionId: 'step-1',
              type: 'output',
              value: { done: true },
              size: 1,
            },
          },
        ],
        missing: [],
      });

      const result = await service.searchStepExecutions(
        { workflowId: 'wf-1', includeInput: true, includeOutput: true },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call._source?.excludes).toEqual(expect.arrayContaining(['input', 'output']));
      expect(mockExecutionsIoDataClient.getByIds).toHaveBeenCalledWith([
        'input:step-1',
        'output:step-1',
      ]);
      expect(result.results[0].output).toEqual({ done: true });
    });

    it('does not call the IO client for output when includeOutput is false', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'step-1',
              _source: { id: 'step-1', outputId: 'output:step-1', inputId: 'input:step-1' },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      const result = await service.searchStepExecutions(
        { workflowId: 'wf-1', includeInput: false, includeOutput: false },
        'default'
      );

      expect(mockExecutionsIoDataClient.getByIds).not.toHaveBeenCalled();
      expect(result.results[0].output).toBeUndefined();
    });

    it('adds startedAt range when startedAfter and startedBefore are provided', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        {
          workflowId: 'wf-1',
          includeInput: true,
          includeOutput: true,
          startedAfter: 'now-1w',
          startedBefore: 'now',
        },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must.some((clause: any) => clause.range?.startedAt)).toBe(true);
    });

    it('restricts the search to the given workflow execution ids', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        { workflowId: 'wf-1', workflowExecutionIds: ['exec-1', 'exec-2'] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must).toContainEqual({
        terms: { workflowRunId: ['exec-1', 'exec-2'] },
      });
    });

    it('does not filter by workflow execution id when none are given', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions({ workflowId: 'wf-1' }, 'default');

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must.some((clause: any) => clause.terms?.workflowRunId)).toBe(false);
    });

    it('matches nothing when an explicitly empty id list is given', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        { workflowId: 'wf-1', workflowExecutionIds: [] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must).toContainEqual({ terms: { workflowRunId: [] } });
    });

    it('restricts the search to a single step type', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        { workflowId: 'wf-1', stepId: 'investigate', stepType: 'ai.agent' },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call.query.bool.must).toContainEqual({ term: { stepType: 'ai.agent' } });
    });

    it('returns only the requested source paths when sourceIncludes is set', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [], total: { value: 0 } } } as any);

      await service.searchStepExecutions(
        { workflowId: 'wf-1', sourceIncludes: ['workflowRunId', 'output.structured_output'] },
        'default'
      );

      const call = mockEsClient.search.mock.calls[0][0] as any;
      expect(call._source).toEqual({ includes: ['workflowRunId', 'outputId'] });
    });

    it('reads only the requested output field from the IO client', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'step-1',
              _source: {
                id: 'step-1',
                workflowRunId: 'run-1',
                outputId: 'output:step-1',
                output: { structured_output: { stale: true } },
              },
            },
          ],
          total: { value: 1 },
        },
      } as any);
      mockExecutionsIoDataClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: 'output:step-1',
              executionId: 'step-1',
              type: 'output',
              value: { structured_output: { answer: 'fresh' } },
              size: 1,
            },
          },
        ],
        missing: [],
      });

      const result = await service.searchStepExecutions(
        { workflowId: 'wf-1', sourceIncludes: ['workflowRunId', 'output.structured_output'] },
        'default'
      );

      expect(mockExecutionsIoDataClient.getByIds).toHaveBeenCalledWith(['output:step-1'], {
        sourceIncludes: ['value.structured_output'],
      });
      expect(result.results[0].output).toEqual({ structured_output: { answer: 'fresh' } });
    });

    it('loads the whole output when sourceIncludes asks for output', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'step-1',
              _source: { id: 'step-1', outputId: 'output:step-1' },
            },
          ],
          total: { value: 1 },
        },
      } as any);
      mockExecutionsIoDataClient.getByIds.mockResolvedValue({ items: [], missing: [] });

      await service.searchStepExecutions(
        { workflowId: 'wf-1', sourceIncludes: ['output'] },
        'default'
      );

      expect(mockExecutionsIoDataClient.getByIds).toHaveBeenCalledWith(['output:step-1']);
    });
  });

  describe('getStepExecution', () => {
    it('returns null when no step found', async () => {
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([], { missing: ['step-1'] })
      );

      const result = await service.getStepExecution(
        { executionId: 'exec-1', id: 'step-1' },
        'default'
      );

      expect(result).toBeNull();
      expect(mockStepDataClient.getByIds).toHaveBeenCalledWith(['step-1'], {
        sourceExcludes: ['input', 'output'],
      });
    });

    it('returns the step execution when found', async () => {
      const stepSource = {
        id: 'step-1',
        workflowRunId: 'exec-1',
        status: 'completed',
        spaceId: 'default',
      } as EsWorkflowStepExecution;
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([stepSource])
      );

      const result = await service.getStepExecution(
        { executionId: 'exec-1', id: 'step-1' },
        'default'
      );

      expect(result).toEqual(stepSource);
    });

    it('fills input and output from the IO client', async () => {
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          {
            id: 'step-1',
            workflowRunId: 'exec-1',
            status: 'completed',
            spaceId: 'default',
            inputId: 'input:step-1',
            outputId: 'output:step-1',
          } as EsWorkflowStepExecution,
        ])
      );
      mockExecutionsIoDataClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: 'input:step-1',
              executionId: 'step-1',
              type: 'input',
              value: { message: 'hello' },
              size: 1,
            },
          },
          {
            document: {
              id: 'output:step-1',
              executionId: 'step-1',
              type: 'output',
              value: 'hello',
              size: 1,
            },
          },
        ],
        missing: [],
      });

      const result = await service.getStepExecution(
        { executionId: 'exec-1', id: 'step-1' },
        'default'
      );

      expect(mockExecutionsIoDataClient.getByIds).toHaveBeenCalledWith([
        'input:step-1',
        'output:step-1',
      ]);
      expect(result?.input).toEqual({ message: 'hello' });
      expect(result?.output).toBe('hello');
    });

    it('drops payloads stored on the step document', async () => {
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          {
            id: 'step-1',
            workflowRunId: 'exec-1',
            status: 'completed',
            spaceId: 'default',
            input: { message: 'stale' },
            output: 'stale',
            inputId: 'input:step-1',
            outputId: 'output:step-1',
          } as unknown as EsWorkflowStepExecution,
        ])
      );
      mockExecutionsIoDataClient.getByIds.mockResolvedValue({
        items: [
          {
            document: {
              id: 'input:step-1',
              executionId: 'step-1',
              type: 'input',
              value: { message: 'fresh' },
              size: 1,
            },
          },
        ],
        missing: ['output:step-1'],
      });

      const result = await service.getStepExecution(
        { executionId: 'exec-1', id: 'step-1' },
        'default'
      );

      expect(result?.input).toEqual({ message: 'fresh' });
      expect(result?.output).toBeUndefined();
    });

    it('returns null when the document belongs to another execution or space', async () => {
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          {
            id: 'step-1',
            workflowRunId: 'other-exec',
            spaceId: 'default',
          } as EsWorkflowStepExecution,
        ])
      );

      await expect(
        service.getStepExecution({ executionId: 'exec-1', id: 'step-1' }, 'default')
      ).resolves.toBeNull();

      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          {
            id: 'step-1',
            workflowRunId: 'exec-1',
            spaceId: 'other-space',
          } as EsWorkflowStepExecution,
        ])
      );

      await expect(
        service.getStepExecution({ executionId: 'exec-1', id: 'step-1' }, 'my-space')
      ).resolves.toBeNull();
    });
  });

  describe('getExecutionLogs', () => {
    it('delegates to workflowEventLoggerService', async () => {
      const params = { executionId: 'exec-1', spaceId: 'default' } as any;

      await service.getExecutionLogs(params);

      expect(mockEventLoggerService.getExecutionLogs).toHaveBeenCalledWith(params);
    });
  });

  describe('getStepLogs', () => {
    it('delegates to workflowEventLoggerService', async () => {
      const params = { executionId: 'exec-1', stepId: 'step-1', spaceId: 'default' } as any;

      await service.getStepLogs(params);

      expect(mockEventLoggerService.getStepLogs).toHaveBeenCalledWith(params);
    });
  });

  describe('getWorkflowExecutionStatuses', () => {
    const execution = (id: string, spaceId = 'default') =>
      ({
        id,
        spaceId,
        workflowId: 'workflow-1',
        status: ExecutionStatus.CANCELLED,
      }) as EsWorkflowExecution;

    it('should read each execution once in a single projected multi-get', async () => {
      mockWorkflowDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([execution('run-1')])
      );

      const result = await service.getWorkflowExecutionStatuses(
        ['run-1', 'run-2', 'run-1'],
        'default'
      );

      expect(mockWorkflowDataClient.getByIds).toHaveBeenCalledTimes(1);
      expect(mockWorkflowDataClient.getByIds).toHaveBeenCalledWith(['run-1', 'run-2'], {
        sourceIncludes: ['spaceId', 'workflowId', 'status'],
      });
      expect(result).toEqual([
        { id: 'run-1', workflowId: 'workflow-1', status: ExecutionStatus.CANCELLED },
      ]);
    });

    it('should leave out an execution when it belongs to another space', async () => {
      mockWorkflowDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([execution('run-1'), execution('run-2', 'other')])
      );

      const result = await service.getWorkflowExecutionStatuses(['run-1', 'run-2'], 'default');

      expect(result.map(({ id }) => id)).toEqual(['run-1']);
    });

    it('should not read anything when no ids are given', async () => {
      await expect(service.getWorkflowExecutionStatuses([], 'default')).resolves.toEqual([]);
      expect(mockWorkflowDataClient.getByIds).not.toHaveBeenCalled();
    });
  });

  describe('getWaitingStepExecutionId', () => {
    const mockParent = (stepExecutionIds?: string[], spaceId = 'default') => {
      mockWorkflowDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([{ spaceId, stepExecutionIds } as EsWorkflowExecution])
      );
    };
    const waitingStep = {
      id: 'step-1',
      spaceId: 'default',
      workflowRunId: 'run-1',
      stepType: 'waitForInput',
      status: 'waiting_for_input',
    } as EsWorkflowStepExecution;

    beforeEach(() => mockParent());

    it('finds a waiting step by its saved ID before search refreshes', async () => {
      mockParent(['step-1']);
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([waitingStep])
      );
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0, relation: 'eq' } },
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
      });

      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBe('step-1');
      expect(mockStepDataClient.search).not.toHaveBeenCalled();
    });

    it.each([
      { status: 'completed' },
      { finishedAt: '2026-09-22T00:00:00Z' },
      { spaceId: 'another-space' },
      { workflowRunId: 'another-run' },
      { stepType: 'wait' },
    ] as Partial<EsWorkflowStepExecution>[])(
      'does not select an ineligible step: %s',
      async (overrides) => {
        mockParent(['step-1']);
        mockStepDataClient.getByIds.mockResolvedValue(
          createMockGetExecutionsByIdsResponse([{ ...waitingStep, ...overrides }])
        );
        expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBeNull();
        expect(mockStepDataClient.search).not.toHaveBeenCalled();
      }
    );

    it('does not read steps from a run in another space', async () => {
      mockParent(['step-1'], 'another-space');
      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBeNull();
      expect(mockStepDataClient.getByIds).not.toHaveBeenCalled();
    });

    it('selects the latest waiting step and leaves claim arbitration to the update', async () => {
      mockParent(['step-1', 'step-2']);
      mockStepDataClient.getByIds.mockResolvedValue(
        createMockGetExecutionsByIdsResponse([
          waitingStep,
          { ...waitingStep, id: 'step-2', hitl: { respondedAt: '2026-09-22T00:00:00Z' } },
        ])
      );
      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBe('step-2');
    });

    it('resolves the only claimable waitForInput step for the run', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: { hits: [{ _id: 'step-exec-7', _source: { id: 'step-exec-7' } }] },
      } as any);

      const id = await service.getWaitingStepExecutionId('run-1', 'default');

      expect(id).toBe('step-exec-7');
      const args = mockEsClient.search.mock.calls[0][0] as {
        index: string;
        size: number;
        query: {
          bool: {
            must: Array<Record<string, unknown>>;
            must_not: Array<Record<string, unknown>>;
          };
        };
      };
      expect(args.index).toBe(WORKFLOWS_STEP_EXECUTIONS_INDEX);
      expect(args.size).toBe(1);
      expect(args.query.bool.must).toEqual(
        expect.arrayContaining([
          { term: { workflowRunId: 'run-1' } },
          { term: { spaceId: 'default' } },
          { terms: { stepType: ['waitForInput', 'waitForApproval'] } },
          { term: { status: 'waiting_for_input' } },
        ])
      );
      // Already-claimed steps are intentionally NOT excluded: the loser of a
      // concurrent resume must still land on the step so the atomic claim can
      // reject it, keeping `markStepAsResponded` the single first-writer-wins gate.
      expect(args.query.bool.must_not).toEqual([{ exists: { field: 'finishedAt' } }]);
    });

    it('returns null when no claimable step is found', async () => {
      mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } } as any);

      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBeNull();
    });

    it('uses the legacy lookup when the saved step ID list is empty', async () => {
      mockParent([]);
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [{ _index: 'steps', _id: 'step-1', _source: { id: 'step-1' } }] },
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
      });

      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBe('step-1');
      expect(mockStepDataClient.getByIds).not.toHaveBeenCalled();
    });

    it('returns null (not throws) when the step-executions index does not exist yet', async () => {
      mockEsClient.search.mockRejectedValueOnce(
        new errors.ResponseError({
          statusCode: 404,
          body: { error: { type: 'index_not_found_exception' } },
          headers: {},
          meta: {} as any,
          warnings: [],
        })
      );

      expect(await service.getWaitingStepExecutionId('run-1', 'default')).toBeNull();
    });
  });

  const stepDoc = (
    input: EsWorkflowStepExecution['input'],
    overrides: Partial<EsWorkflowStepExecution> = {}
  ): EsWorkflowStepExecution => ({
    id: 'step-exec-1',
    spaceId: 'default',
    stepId: 'ask',
    stepType: 'waitForInput',
    scopeStack: [],
    workflowRunId: 'run-1',
    workflowId: 'wf-1',
    status: ExecutionStatus.WAITING_FOR_INPUT,
    startedAt: '2026-04-29T09:00:00.000Z',
    topologicalIndex: 0,
    globalExecutionIndex: 0,
    stepExecutionIndex: 0,
    input,
    ...overrides,
  });

  /**
   * Makes the next bulk call run its updater once per doc, like the bulk helper does on each
   * version-conflict retry, then report the write; returns the patches those runs produce.
   */
  const mockBulkUpdaterRuns = (
    docs: EsWorkflowStepExecution[]
  ): Array<Partial<EsWorkflowStepExecution> | 'noop'> => {
    const patches: Array<Partial<EsWorkflowStepExecution> | 'noop'> = [];
    mockStepDataClient.bulk.mockImplementationOnce(async ({ items: [item] }) => {
      const { updater } = item;
      if (!updater) {
        throw new Error('Expected a bulk updater item');
      }
      patches.push(...docs.map((doc) => updater(doc)));
      return {
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'updated' }],
      };
    });
    return patches;
  };

  describe('markStepAsResponded', () => {
    const audit = {
      respondedBy: 'alice',
      respondedAt: '2026-04-29T10:00:00.000Z',
      channel: 'inbox',
    };

    it('issues a bulk updater guarded on spaceId with refresh: wait_for', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'updated' }],
      });

      const claim = await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default');

      expect(claim).toEqual(audit);
      expect(mockStepDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          refresh: 'wait_for',
          items: [
            expect.objectContaining({
              operation: 'update',
              documentId: 'step-exec-1',
              retryOnConflict: 3,
              sourceFields: expect.arrayContaining(['spaceId', 'workflowRunId']),
              updater: expect.any(Function),
            }),
          ],
        })
      );
    });

    it('forces a refresh when the caller asks to refresh immediately', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'updated' }],
      });

      await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default', {
        refreshImmediately: true,
      });

      expect(mockStepDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: true })
      );
    });

    it('scopes the claim to the given execution so a step of another run is not stamped', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'updated' }],
      });

      await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default');

      const { updater } = mockStepDataClient.bulk.mock.calls[0][0].items[0] as unknown as {
        updater: (current: Record<string, unknown>) => unknown;
      };
      const waitingStep = {
        spaceId: 'default',
        stepType: 'waitForInput',
        status: ExecutionStatus.WAITING_FOR_INPUT,
      };
      expect(updater({ ...waitingStep, workflowRunId: 'run-1' })).toEqual(
        expect.objectContaining({ hitl: expect.objectContaining({ respondedBy: 'alice' }) })
      );
      expect(updater({ ...waitingStep, workflowRunId: 'run-2' })).toBe('noop');
    });

    it('returns null when the bulk updater no-ops', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'noop' }],
      });

      const claim = await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default');

      expect(claim).toBeNull();
    });

    it('returns null when the step doc is gone (document_missing_exception)', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [
          {
            id: 'step-exec-gone',
            index: '',
            error: {
              type: 'document_missing_exception',
              reason: '[_doc][step-exec-gone]: document missing',
            },
          },
        ],
      });

      const claim = await service.markStepAsResponded('step-exec-gone', 'run-1', audit, 'default');

      expect(claim).toBeNull();
    });

    it('logs and rethrows on any other ES failure so the caller can decide', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [
          {
            id: 'step-exec-1',
            index: '.workflows-step-executions',
            error: { type: 'cluster_block_exception', reason: 'boom' },
          },
        ],
      });

      await expect(
        service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default')
      ).rejects.toThrow('Bulk updater write failed');
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to mark step execution step-exec-1 as responded')
      );
    });

    it('throws when version conflicts outlast the retries', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [
          {
            id: 'step-exec-1',
            index: '.workflows-step-executions',
            error: { type: 'version_conflict_engine_exception', reason: 'version conflict' },
          },
        ],
      });

      await expect(
        service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default')
      ).rejects.toThrow('Version conflict claiming step execution step-exec-1');
    });

    it('returns the token stripped by the last updater run that produced a patch', async () => {
      // The first run lost a version race; the retry read a re-issued token.
      const patches = mockBulkUpdaterRuns([
        stepDoc({
          [HITL_TOKEN_HASH_INPUT_FIELD]: 'stale-hash',
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: '2099-01-01T00:00:00.000Z',
        }),
        stepDoc({
          [HITL_TOKEN_HASH_INPUT_FIELD]: 'fresh-hash',
          [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: '2099-02-01T00:00:00.000Z',
        }),
      ]);

      const claim = await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default');

      expect(patches).toHaveLength(2);
      expect(patches).not.toContain('noop');
      expect(claim).toEqual({
        ...audit,
        strippedToken: {
          hash: 'fresh-hash',
          expiresAt: '2099-02-01T00:00:00.000Z',
          source: 'input',
          mirroredOnInput: false,
        },
      });
    });

    it('returns no token when the claimed step did not hold one', async () => {
      mockBulkUpdaterRuns([stepDoc({ foo: 'bar' })]);

      const claim = await service.markStepAsResponded('step-exec-1', 'run-1', audit, 'default');

      expect(claim).toStrictEqual(audit);
    });
  });

  describe('releaseHitlStepClaim', () => {
    const claim: HitlStepClaim = {
      respondedBy: 'alice',
      respondedAt: '2026-04-29T10:00:00.000Z',
      channel: 'inbox',
      strippedToken: {
        hash: 'secret-token-hash',
        expiresAt: '2099-01-01T00:00:00.000Z',
        source: 'input',
        mirroredOnInput: false,
      },
    };

    it('releases the claim with the release updater and refresh: wait_for', async () => {
      const patches = mockBulkUpdaterRuns([
        stepDoc(
          {
            foo: 'bar',
            [HITL_TOKEN_HASH_INPUT_FIELD]: null,
            [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: null,
          },
          {
            hitl: {
              respondedBy: 'alice',
              respondedAt: '2026-04-29T10:00:00.000Z',
              channel: 'inbox',
            },
          }
        ),
      ]);

      const released = await service.releaseHitlStepClaim('step-exec-1', claim, 'default');

      expect(released).toBe(true);
      expect(mockStepDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          refresh: 'wait_for',
          items: [
            expect.objectContaining({
              operation: 'update',
              documentId: 'step-exec-1',
              retryOnConflict: 3,
              updater: expect.any(Function),
            }),
          ],
        })
      );
      expect(patches).toEqual([
        {
          hitl: null,
          input: {
            foo: 'bar',
            [HITL_TOKEN_HASH_INPUT_FIELD]: 'secret-token-hash',
            [HITL_TOKEN_EXPIRES_AT_INPUT_FIELD]: '2099-01-01T00:00:00.000Z',
          },
        },
      ]);
    });

    it('returns false when the bulk updater no-ops', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ id: 'step-exec-1', index: '.workflows-step-executions', result: 'noop' }],
      });

      expect(await service.releaseHitlStepClaim('step-exec-1', claim, 'default')).toBe(false);
    });

    it('returns false when the step doc is gone (document_missing_exception)', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [
          {
            id: 'step-exec-1',
            index: '',
            error: {
              type: 'document_missing_exception',
              reason: '[_doc][step-exec-1]: document missing',
            },
          },
        ],
      });

      expect(await service.releaseHitlStepClaim('step-exec-1', claim, 'default')).toBe(false);
    });

    it('logs without the token hash and throws when version conflicts outlast the retries', async () => {
      mockStepDataClient.bulk.mockResolvedValueOnce({
        errors: true,
        items: [
          {
            id: 'step-exec-1',
            index: '.workflows-step-executions',
            error: { type: 'version_conflict_engine_exception', reason: 'version conflict' },
          },
        ],
      });

      await expect(service.releaseHitlStepClaim('step-exec-1', claim, 'default')).rejects.toThrow(
        'Version conflict releasing the claim on step execution step-exec-1'
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to release the claim on step execution step-exec-1')
      );
      expect(JSON.stringify(mockLogger.error.mock.calls)).not.toContain('secret-token-hash');
    });
  });
});

interface ExecutionFixture {
  id: string;
  workflowId: string;
  workflowUid: string;
  spaceId: string;
  status: string;
  startedAt: string;
}

const executionDocument = (
  id: string,
  workflowId: string,
  workflowUid: string
): ExecutionFixture => ({
  id,
  workflowId,
  workflowUid,
  spaceId: 'my-space',
  status: 'completed',
  startedAt: '2026-01-01T00:00:00.000Z',
});

const asClauses = (value: unknown): unknown[] => {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
};

/** Applies the document-identity clauses these tests build. Unknown clauses fail the test. */
const matchesExecutionQuery = (execution: ExecutionFixture, query: unknown): boolean => {
  if (query == null || typeof query !== 'object') {
    throw new Error(`Unsupported execution query: ${JSON.stringify(query)}`);
  }
  const clause = query as Record<string, unknown>;
  if ('term' in clause && clause.term && typeof clause.term === 'object') {
    return Object.entries(clause.term as Record<string, unknown>).every(([field, expected]) => {
      const value =
        expected != null && typeof expected === 'object' && 'value' in expected
          ? (expected as { value: unknown }).value
          : expected;
      return execution[field as keyof ExecutionFixture] === value;
    });
  }
  if ('exists' in clause && clause.exists && typeof clause.exists === 'object') {
    const field = (clause.exists as { field?: string }).field;
    return field != null && execution[field as keyof ExecutionFixture] != null;
  }
  if ('bool' in clause && clause.bool && typeof clause.bool === 'object') {
    const bool = clause.bool as {
      must?: unknown;
      must_not?: unknown;
      should?: unknown;
      minimum_should_match?: number;
    };
    const must = asClauses(bool.must);
    const mustNot = asClauses(bool.must_not);
    const should = asClauses(bool.should);
    const minimumShouldMatch = bool.minimum_should_match ?? (should.length > 0 ? 1 : 0);
    return (
      must.every((entry) => matchesExecutionQuery(execution, entry)) &&
      mustNot.every((entry) => !matchesExecutionQuery(execution, entry)) &&
      should.filter((entry) => matchesExecutionQuery(execution, entry)).length >= minimumShouldMatch
    );
  }
  throw new Error(`Unsupported execution query: ${JSON.stringify(query)}`);
};
