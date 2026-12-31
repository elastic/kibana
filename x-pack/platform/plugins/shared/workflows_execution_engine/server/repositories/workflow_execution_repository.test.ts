/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ConcurrencySlotOccupyingExecutionStatuses,
  ExecutionStatus,
  NonTerminalExecutionStatuses,
} from '@kbn/workflows';
import type { WorkflowExecutionsDataClient } from './data_access_layer';
import {
  createMockGetExecutionsByIdsResponse,
  createMockWorkflowDataClient,
} from './data_access_layer/mocks';
import { isBulkUpdaterItem } from './data_access_layer/types';
import { WorkflowExecutionRepository } from './workflow_execution_repository';

const asBulkResponse = (value: unknown) =>
  value as Awaited<ReturnType<WorkflowExecutionsDataClient['bulk']>>;

const asSearchResponse = (value: unknown) =>
  value as Awaited<ReturnType<WorkflowExecutionsDataClient['search']>>;

const asCountResponse = (value: unknown) =>
  value as Awaited<ReturnType<WorkflowExecutionsDataClient['count']>>;

describe('WorkflowExecutionRepository', () => {
  let repository: WorkflowExecutionRepository;
  let workflowExecutionsDataClient: jest.Mocked<WorkflowExecutionsDataClient>;

  beforeEach(() => {
    workflowExecutionsDataClient = createMockWorkflowDataClient();
    repository = new WorkflowExecutionRepository(workflowExecutionsDataClient);
    // Default success response; tests that need specific items override this.
    workflowExecutionsDataClient.bulk.mockResolvedValue(
      asBulkResponse({ errors: false, items: [] })
    );
  });

  describe('countQuotaUsage', () => {
    const bucket = {
      spaceId: 'space',
      workflowId: 'report',
      workflowUid: 'current',
      key: 'manual',
      start: '2026-12-17T00:00:00.000Z',
      resetsAt: '2026-12-18T00:00:00.000Z',
    };

    it('counts non-skipped runs in each half-open window in request order', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          aggregations: { usage: { buckets: [{ doc_count: 0 }, { doc_count: 4 }] } },
        })
      );
      await expect(
        repository.countQuotaUsage([bucket, { ...bucket, key: 'alerts', excludeIds: ['local'] }])
      ).resolves.toEqual([0, 4]);
      expect(workflowExecutionsDataClient.search).toHaveBeenCalledTimes(1);
      const filter = (key: string) => [
        { term: { spaceId: 'space' } },
        { term: { workflowId: 'report' } },
        { term: { workflowUid: 'current' } },
        { term: { quotaKey: key } },
        { range: { createdAt: { gte: bucket.start, lt: bucket.resetsAt } } },
      ];
      expect(workflowExecutionsDataClient.search.mock.calls[0][0]).toMatchObject({
        size: 0,
        query: { bool: { must_not: [{ term: { status: ExecutionStatus.SKIPPED } }] } },
      });
      expect(workflowExecutionsDataClient.search.mock.calls[0][0].aggs).toEqual({
        usage: {
          filters: {
            filters: [
              { bool: { filter: filter('manual') } },
              { bool: { filter: filter('alerts'), must_not: [{ terms: { id: ['local'] } }] } },
            ],
          },
        },
      });
    });

    it.each([{ timed_out: true }, { _shards: { failed: 1 } }, { aggregations: {} }])(
      'rejects a partial count: %j',
      async (partial) => {
        workflowExecutionsDataClient.search.mockResolvedValue(
          asSearchResponse({
            aggregations: { usage: { buckets: [{ doc_count: 0 }] } },
            ...partial,
          })
        );
        await expect(repository.countQuotaUsage([bucket])).rejects.toThrow(
          'Incomplete trigger quota'
        );
      }
    );
  });

  describe('discardUnstartedExecution', () => {
    it('removes only the rejected execution in its space', async () => {
      workflowExecutionsDataClient.deleteByQuery.mockResolvedValue({ deleted: 1 } as never);
      await repository.discardUnstartedExecution('execution', 'space');
      expect(workflowExecutionsDataClient.deleteByQuery).toHaveBeenCalledWith({
        query: {
          bool: { filter: [{ ids: { values: ['execution'] } }, { term: { spaceId: 'space' } }] },
        },
        refresh: true,
      });
    });
    it('reports partial cleanup failures', async () => {
      workflowExecutionsDataClient.deleteByQuery.mockResolvedValue({
        failures: [{ cause: {} }],
      } as never);
      await expect(repository.discardUnstartedExecution('execution', 'space')).rejects.toThrow(
        'Failed to discard'
      );
    });
  });

  describe('conditional terminal updates', () => {
    it.each([
      { options: undefined, refresh: 'wait_for' },
      { options: { refresh: false }, refresh: false },
    ])(
      'uses the observed revision without retrying a stale update (refresh=$refresh)',
      async ({ options, refresh }) => {
        workflowExecutionsDataClient.bulk.mockResolvedValue({
          errors: false,
          items: [{ id: 'execution', index: '.workflows-executions' }],
        });
        const update = { id: 'execution', status: ExecutionStatus.FAILED };
        await expect(
          repository.tryUpdateWorkflowExecutionWithVersion(
            update,
            { seqNo: 4, primaryTerm: 2 },
            options
          )
        ).resolves.toBe(true);
        expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
          items: [{ operation: 'update', document: update, seqNo: 4, primaryTerm: 2 }],
          refresh,
        });
      }
    );

    it.each(['version_conflict_engine_exception', 'document_missing_exception'])(
      'preserves a concurrent winner on %s',
      async (type) => {
        workflowExecutionsDataClient.bulk.mockResolvedValue({
          errors: true,
          items: [{ id: 'execution', index: '.workflows-executions', error: { type } }],
        });
        await expect(
          repository.tryUpdateWorkflowExecutionWithVersion(
            { id: 'execution', status: ExecutionStatus.FAILED },
            { seqNo: 4, primaryTerm: 2 }
          )
        ).resolves.toBe(false);
      }
    );

    it('reports storage failures instead of treating them as a competing update', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            id: 'execution',
            index: '.workflows-executions',
            error: { type: 'unavailable_shards_exception', reason: 'Unavailable' },
          },
        ],
      });
      await expect(
        repository.tryUpdateWorkflowExecutionWithVersion(
          { id: 'execution' },
          { seqNo: 4, primaryTerm: 2 }
        )
      ).rejects.toThrow('Unavailable');
    });

    it('rejects an empty update result', async () => {
      await expect(
        repository.tryUpdateWorkflowExecutionWithVersion(
          { id: 'execution' },
          { seqNo: 4, primaryTerm: 2 }
        )
      ).rejects.toThrow('Missing update result');
    });
  });

  describe('createWorkflowExecution', () => {
    it('should create a workflow execution', async () => {
      const workflowExecution = { id: '1', workflowId: 'test-workflow', spaceId: 'default' };
      await repository.createWorkflowExecution(workflowExecution);
      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        items: [{ operation: 'create', document: workflowExecution }],
        refresh: false,
      });
    });

    it('should throw an error if ID is missing during creation', async () => {
      await expect(repository.createWorkflowExecution({})).rejects.toThrow(
        'Workflow execution ID is required for creation'
      );
    });

    describe('on a create version conflict', () => {
      beforeEach(() => {
        workflowExecutionsDataClient.bulk.mockResolvedValue(
          asBulkResponse({
            errors: true,
            items: [
              {
                id: '1',
                error: {
                  type: 'version_conflict_engine_exception',
                  reason: 'document already exists',
                },
              },
            ],
          })
        );
      });

      it('treats a stored document from an earlier attempt of the same create as created', async () => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse([
            { id: '1', workflowId: 'wf', spaceId: 'default' } as any,
          ])
        );

        await expect(
          repository.createWorkflowExecution({ id: '1', workflowId: 'wf', spaceId: 'default' })
        ).resolves.toBeUndefined();
        expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['1'], {
          sourceIncludes: ['spaceId', 'workflowId'],
        });
        expect(workflowExecutionsDataClient.refresh).not.toHaveBeenCalled();
      });

      it.each([true, 'wait_for'] as const)(
        'refreshes after recovering the create when refresh is %s',
        async (refresh) => {
          workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
            createMockGetExecutionsByIdsResponse([
              { id: '1', workflowId: 'wf', spaceId: 'default' } as any,
            ])
          );

          await repository.createWorkflowExecution(
            { id: '1', workflowId: 'wf', spaceId: 'default' },
            { refresh }
          );

          expect(workflowExecutionsDataClient.refresh).toHaveBeenCalledTimes(1);
        }
      );

      it('does not refresh when the conflict is not recovered', async () => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse([
            { id: '1', workflowId: 'other', spaceId: 'default' } as any,
          ])
        );

        await expect(
          repository.createWorkflowExecution(
            { id: '1', workflowId: 'wf', spaceId: 'default' },
            { refresh: 'wait_for' }
          )
        ).rejects.toThrow('Failed to create workflow execution 1');
        expect(workflowExecutionsDataClient.refresh).not.toHaveBeenCalled();
      });

      it.each([
        ['space', { id: '1', workflowId: 'wf', spaceId: 'other' }],
        ['workflow', { id: '1', workflowId: 'other', spaceId: 'default' }],
      ])('throws when the stored document belongs to another %s', async (_, stored) => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse([stored as any])
        );

        await expect(
          repository.createWorkflowExecution({ id: '1', workflowId: 'wf', spaceId: 'default' })
        ).rejects.toThrow('Failed to create workflow execution 1: document already exists');
      });

      it('throws when the stored document is not found', async () => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse([], { missing: ['1'] })
        );

        await expect(
          repository.createWorkflowExecution({ id: '1', workflowId: 'wf', spaceId: 'default' })
        ).rejects.toThrow('Failed to create workflow execution 1: document already exists');
      });
    });

    it('throws on other item-level errors without reading the stored document', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [{ id: '1', error: { type: 'mapper_parsing_exception', reason: 'bad field' } }],
        })
      );

      await expect(
        repository.createWorkflowExecution({ id: '1', workflowId: 'wf', spaceId: 'default' })
      ).rejects.toThrow('Failed to create workflow execution 1: bad field');
      expect(workflowExecutionsDataClient.getByIds).not.toHaveBeenCalled();
    });
  });

  describe('bulkCreateWorkflowExecutions', () => {
    it('returns an empty array and skips ES when no executions are provided', async () => {
      const result = await repository.bulkCreateWorkflowExecutions([]);
      expect(result).toEqual([]);
      expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    });

    it('issues a single _bulk create call with provided docs and refresh option', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'e1' }, { id: 'e2' }],
        })
      );

      const executions = [
        { id: 'e1', workflowId: 'wf-a', spaceId: 'default' },
        { id: 'e2', workflowId: 'wf-b', spaceId: 'default' },
      ];

      const result = await repository.bulkCreateWorkflowExecutions(executions, {
        refresh: 'wait_for',
      });

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledTimes(1);
      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        refresh: 'wait_for',
        items: [
          { operation: 'create', document: executions[0] },
          { operation: 'create', document: executions[1] },
        ],
      });

      expect(result).toEqual([{ id: 'e1' }, { id: 'e2' }]);
    });

    it('defaults refresh to false when not provided', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'e1' }],
        })
      );

      await repository.bulkCreateWorkflowExecutions([{ id: 'e1' }]);

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: undefined })
      );
    });

    it('maps per-doc bulk errors back to per-item results in input order', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            { id: 'e1' },
            {
              id: 'e2',
              error: { type: 'version_conflict_engine_exception', reason: 'doc already exists' },
            },
            { id: 'e3' },
          ],
        })
      );
      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([], { missing: ['e2'] })
      );

      const result = await repository.bulkCreateWorkflowExecutions([
        { id: 'e1' },
        { id: 'e2' },
        { id: 'e3' },
      ]);

      expect(result).toEqual([
        { id: 'e1' },
        { id: 'e2', error: 'doc already exists' },
        { id: 'e3' },
      ]);
    });

    it('treats conflicts on documents from an earlier attempt of the same create as created', async () => {
      const conflict = {
        type: 'version_conflict_engine_exception',
        reason: 'doc already exists',
      };
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            { id: 'e1' },
            { id: 'e2', error: conflict },
            { id: 'e3', error: conflict },
            { id: 'e4', error: { type: 'mapper_parsing_exception', reason: 'bad field' } },
          ],
        })
      );
      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([
          { id: 'e2', workflowId: 'wf', spaceId: 'default' } as any,
          { id: 'e3', workflowId: 'wf', spaceId: 'other' } as any,
        ])
      );

      const result = await repository.bulkCreateWorkflowExecutions([
        { id: 'e1', workflowId: 'wf', spaceId: 'default' },
        { id: 'e2', workflowId: 'wf', spaceId: 'default' },
        { id: 'e3', workflowId: 'wf', spaceId: 'default' },
        { id: 'e4', workflowId: 'wf', spaceId: 'default' },
      ]);

      expect(result).toEqual([
        { id: 'e1' },
        { id: 'e2' },
        { id: 'e3', error: 'doc already exists' },
        { id: 'e4', error: 'bad field' },
      ]);
      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledTimes(1);
      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['e2', 'e3'], {
        sourceIncludes: ['spaceId', 'workflowId'],
      });
      expect(workflowExecutionsDataClient.refresh).not.toHaveBeenCalled();
    });

    describe('refresh after recovered conflicts', () => {
      const conflict = {
        type: 'version_conflict_engine_exception',
        reason: 'doc already exists',
      };
      const executions = [
        { id: 'e1', workflowId: 'wf', spaceId: 'default' },
        { id: 'e2', workflowId: 'wf', spaceId: 'default' },
      ];

      beforeEach(() => {
        workflowExecutionsDataClient.bulk.mockResolvedValue(
          asBulkResponse({
            errors: true,
            items: [
              { id: 'e1', error: conflict },
              { id: 'e2', error: conflict },
            ],
          })
        );
      });

      it('refreshes once when several conflicts are recovered', async () => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse(executions as any[])
        );

        const result = await repository.bulkCreateWorkflowExecutions(executions, {
          refresh: 'wait_for',
        });

        expect(result).toEqual([{ id: 'e1' }, { id: 'e2' }]);
        expect(workflowExecutionsDataClient.refresh).toHaveBeenCalledTimes(1);
      });

      it('does not refresh when no conflict is recovered', async () => {
        workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
          createMockGetExecutionsByIdsResponse([], { missing: ['e1', 'e2'] })
        );

        await repository.bulkCreateWorkflowExecutions(executions, { refresh: 'wait_for' });

        expect(workflowExecutionsDataClient.refresh).not.toHaveBeenCalled();
      });
    });

    it('throws when any execution is missing an id and does not call ES', async () => {
      await expect(repository.bulkCreateWorkflowExecutions([{ id: 'e1' }, {}])).rejects.toThrow(
        'Workflow execution ID is required for bulk create'
      );
      expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    });

    it('should respect space isolation when getting workflow execution by ID', async () => {
      const workflowExecution = { id: '1', workflowId: 'test-workflow', spaceId: 'space1' };
      await repository.createWorkflowExecution(workflowExecution);

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [
            expect.objectContaining({
              operation: 'create',
              document: expect.objectContaining({
                spaceId: 'space1',
              }),
            }),
          ],
        })
      );

      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([
          { id: '1', workflowId: 'test-workflow', spaceId: 'space1' } as any,
        ])
      );

      const result = await repository.getWorkflowExecutionById('1', 'space2');

      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['1']);
      expect(result).toBeNull();
    });

    it('should return document when spaceId matches', async () => {
      const workflowExecution = { id: '1', workflowId: 'test-workflow', spaceId: 'space1' };
      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([workflowExecution as any])
      );

      const result = await repository.getWorkflowExecutionById('1', 'space1');

      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['1']);
      expect(result).toEqual(workflowExecution);
    });

    it('should return null when document is not found', async () => {
      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([])
      );

      const result = await repository.getWorkflowExecutionById('non-existent', 'space1');

      expect(result).toBeNull();
    });

    it('should throw error for non-404 errors', async () => {
      const serverError = new Error('Internal Server Error');
      workflowExecutionsDataClient.getByIds.mockRejectedValueOnce(serverError);

      await expect(repository.getWorkflowExecutionById('1', 'space1')).rejects.toThrow(
        'Internal Server Error'
      );
    });
  });

  describe('getWorkflowExecutionsByIds', () => {
    beforeEach(() => {
      workflowExecutionsDataClient.getByIds.mockResolvedValueOnce(
        createMockGetExecutionsByIdsResponse([
          { id: '1', spaceId: 'default' } as any,
          { id: '2', spaceId: 'other' } as any,
        ])
      );
    });

    it('reads the full documents and leaves out other spaces', async () => {
      const executions = await repository.getWorkflowExecutionsByIds(['1', '2'], 'default');

      expect([...executions.keys()]).toEqual(['1']);
      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['1', '2'], undefined);
    });

    it('reads only the requested fields', async () => {
      await repository.getWorkflowExecutionsByIds(['1', '2'], 'default', {
        sourceIncludes: ['spaceId', 'status'],
      });

      expect(workflowExecutionsDataClient.getByIds).toHaveBeenCalledWith(['1', '2'], {
        sourceIncludes: ['spaceId', 'status'],
      });
    });
  });

  describe('updateWorkflowExecution', () => {
    it('should update a workflow execution', async () => {
      const workflowExecution = { id: '1', status: ExecutionStatus.RUNNING };
      await repository.updateWorkflowExecution(workflowExecution);
      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        items: [{ operation: 'update', document: workflowExecution, retryOnConflict: 3 }],
        refresh: false,
      });
    });

    it('retries version conflicts so a concurrent writer cannot fail the update', async () => {
      await repository.updateWorkflowExecution({ id: '1', status: ExecutionStatus.RUNNING });

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          items: expect.arrayContaining([expect.objectContaining({ retryOnConflict: 3 })]),
        })
      );
    });

    it('should throw an error if ID is missing during update', async () => {
      await expect(repository.updateWorkflowExecution({})).rejects.toThrow(
        'Workflow execution ID is required for update'
      );
    });

    it('should throw when the bulk response contains an item-level error', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            { id: '1', error: { type: 'document_missing_exception', reason: 'document missing' } },
          ],
        })
      );

      await expect(
        repository.updateWorkflowExecution({ id: '1', status: ExecutionStatus.RUNNING })
      ).rejects.toThrow('Failed to update workflow execution 1: document missing');
    });
  });

  describe('searchWorkflowExecutions', () => {
    it('should search workflow executions with default size', async () => {
      const mockHits = [
        { _source: { id: '1', workflowId: 'workflow-1' } },
        { _source: { id: '2', workflowId: 'workflow-1' } },
      ];
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockHits, total: { value: 2, relation: 'eq' } },
        })
      );

      const query = { term: { workflowId: 'workflow-1' } };
      const result = await repository.searchWorkflowExecutions(query);

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        query,
        size: 10,
      });
      expect(result).toEqual(mockHits);
    });

    it('should search workflow executions with custom size', async () => {
      const mockHits = [{ _source: { id: '1', workflowId: 'workflow-1' } }];
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockHits, total: { value: 1, relation: 'eq' } },
        })
      );

      const query = { term: { workflowId: 'workflow-1' } };
      const result = await repository.searchWorkflowExecutions(query, 5);

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        query,
        size: 5,
      });
      expect(result).toEqual(mockHits);
    });

    it('should handle complex queries', async () => {
      const mockHits: unknown[] = [];
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockHits, total: { value: 0, relation: 'eq' } },
        })
      );

      const query = {
        bool: {
          must: [{ term: { workflowId: 'workflow-1' } }, { term: { spaceId: 'default' } }],
        },
      };
      const result = await repository.searchWorkflowExecutions(query, 20);

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        query,
        size: 20,
      });
      expect(result).toEqual(mockHits);
    });
  });

  describe('hasRunningExecution', () => {
    it('should return true when running execution exists', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 1, relation: 'eq' } },
        })
      );

      const result = await repository.hasRunningExecution('workflow-1', 'default');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        size: 0,
        terminate_after: 1,
        track_total_hits: true,
        _source: false,
        query: {
          bool: {
            filter: [
              { term: { workflowId: 'workflow-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: NonTerminalExecutionStatuses,
                },
              },
            ],
          },
        },
      });
      expect(result).toBe(true);
    });

    it('should return false when no running execution exists', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      const result = await repository.hasRunningExecution('workflow-1', 'default');

      expect(result).toBe(false);
    });

    it('should filter by triggeredBy when provided', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 1, relation: 'eq' } },
        })
      );

      const result = await repository.hasRunningExecution('workflow-1', 'default', 'scheduled');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        size: 0,
        terminate_after: 1,
        track_total_hits: true,
        _source: false,
        query: {
          bool: {
            filter: [
              { term: { workflowId: 'workflow-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: NonTerminalExecutionStatuses,
                },
              },
              { term: { triggeredBy: 'scheduled' } },
            ],
          },
        },
      });
      expect(result).toBe(true);
    });

    it('should handle total as number', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: 5 },
        })
      );

      const result = await repository.hasRunningExecution('workflow-1', 'default');

      expect(result).toBe(true);
    });
  });

  describe('getRunningExecutionsByWorkflowId', () => {
    it('should return running executions for a workflow using optimized query', async () => {
      const mockHits = [
        {
          _source: {
            id: 'exec-1',
            workflowId: 'workflow-1',
            spaceId: 'default',
            status: ExecutionStatus.RUNNING,
          },
        },
      ];
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockHits, total: { value: 1, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByWorkflowId('workflow-1', 'default');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        size: 1,
        terminate_after: 1,
        query: {
          bool: {
            filter: [
              { term: { workflowId: 'workflow-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: NonTerminalExecutionStatuses,
                },
              },
            ],
          },
        },
      });
      expect(result).toEqual(mockHits);
    });

    it('should filter by triggeredBy when provided', async () => {
      const mockHits = [
        {
          _source: {
            id: 'exec-1',
            workflowId: 'workflow-1',
            spaceId: 'default',
            status: ExecutionStatus.PENDING,
            triggeredBy: 'scheduled',
          },
        },
      ];
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockHits, total: { value: 1, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByWorkflowId(
        'workflow-1',
        'default',
        'scheduled'
      );

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        size: 1,
        terminate_after: 1,
        query: {
          bool: {
            filter: [
              { term: { workflowId: 'workflow-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: NonTerminalExecutionStatuses,
                },
              },
              { term: { triggeredBy: 'scheduled' } },
            ],
          },
        },
      });
      expect(result).toEqual(mockHits);
    });

    it('should return empty array when no running executions exist', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByWorkflowId('workflow-1', 'default');

      expect(result).toEqual([]);
    });

    it('should use filter context for better performance', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.getRunningExecutionsByWorkflowId('workflow-1', 'default');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.any(Array),
            }),
          }),
        })
      );
    });

    it('should respect space isolation', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.getRunningExecutionsByWorkflowId('workflow-1', 'space-1');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              filter: expect.arrayContaining([{ term: { spaceId: 'space-1' } }]),
            }),
          }),
        })
      );
    });
  });

  describe('getRunningExecutionsByConcurrencyGroup', () => {
    it('should query for concurrency-slot execution IDs by concurrency group key', async () => {
      const mockExecutions = [
        {
          _id: 'exec-1',
          _source: {
            id: 'exec-1',
          },
        },
        {
          _id: 'exec-2',
          _source: {
            id: 'exec-2',
          },
        },
      ];

      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockExecutions, total: { value: 2, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByConcurrencyGroup('server-1', 'default');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        query: {
          bool: {
            filter: [
              { term: { concurrencyGroupKey: 'server-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: ConcurrencySlotOccupyingExecutionStatuses,
                },
              },
            ],
          },
        },
        _source: ['id'],
        sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
        size: 5000,
      });

      expect(result).toHaveLength(2);
      expect(result[0]).toBe('exec-1');
      expect(result[1]).toBe('exec-2');
    });

    it('should exclude specified execution ID from results', async () => {
      const mockExecutions = [
        {
          _id: 'exec-2',
          _source: {
            id: 'exec-2',
          },
        },
      ];

      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockExecutions, total: { value: 1, relation: 'eq' } },
        })
      );

      await repository.getRunningExecutionsByConcurrencyGroup('server-1', 'default', 'exec-1');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        query: {
          bool: {
            filter: [
              { term: { concurrencyGroupKey: 'server-1' } },
              { term: { spaceId: 'default' } },
              {
                terms: {
                  status: ConcurrencySlotOccupyingExecutionStatuses,
                },
              },
              {
                bool: {
                  must_not: [{ term: { id: 'exec-1' } }],
                },
              },
            ],
          },
        },
        _source: ['id'],
        sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
        size: 5000,
      });
    });

    it('should return execution IDs sorted by createdAt ascending (oldest first)', async () => {
      const mockExecutions = [
        {
          _id: 'exec-1',
          _source: {
            id: 'exec-1',
          },
        },
        {
          _id: 'exec-2',
          _source: {
            id: 'exec-2',
          },
        },
        {
          _id: 'exec-3',
          _source: {
            id: 'exec-3',
          },
        },
      ];

      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: mockExecutions, total: { value: 3, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByConcurrencyGroup('server-1', 'default');

      // ES returns sorted results, so we expect them in order
      expect(result).toHaveLength(3);
      expect(result[0]).toBe('exec-1');
      expect(result[1]).toBe('exec-2');
      expect(result[2]).toBe('exec-3');
    });

    it('should return empty array when no running executions found', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      const result = await repository.getRunningExecutionsByConcurrencyGroup('server-1', 'default');

      expect(result).toHaveLength(0);
    });

    it('should use default size of 5000 when not provided', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.getRunningExecutionsByConcurrencyGroup('server-1', 'default');

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 5000,
        })
      );
    });

    it('should respect custom size parameter', async () => {
      const mockExecutions = Array.from({ length: 5 }, (_, i) => ({
        _id: `exec-${i + 1}`,
        _source: { id: `exec-${i + 1}` },
      }));

      workflowExecutionsDataClient.search.mockImplementation((params: any) => {
        const size = params.size || 5000;
        return Promise.resolve(
          asSearchResponse({
            hits: {
              hits: mockExecutions.slice(0, size),
              total: { value: mockExecutions.length, relation: 'eq' as const },
            },
          })
        );
      });

      const result = await repository.getRunningExecutionsByConcurrencyGroup(
        'server-1',
        'default',
        undefined,
        3
      );

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 3,
        })
      );
      expect(result).toHaveLength(3);
    });

    it('should cap size at 10000 (ES max_result_window)', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.getRunningExecutionsByConcurrencyGroup(
        'server-1',
        'default',
        undefined,
        15000
      );

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 10000, // Capped at ES max_result_window
        })
      );
    });
  });

  describe('bulkUpdateWorkflowExecutions', () => {
    it('skips the refresh when the caller does not need one', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({ errors: false, items: [{ id: 'exec-1' }] })
      );

      await repository.bulkUpdateWorkflowExecutions([{ id: 'exec-1', cancelRequested: true }], {
        refresh: false,
      });

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: false })
      );
    });

    it('should successfully bulk update multiple workflow executions', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1' }, { id: 'exec-2' }],
        })
      );

      await repository.bulkUpdateWorkflowExecutions([
        {
          id: 'exec-1',
          status: ExecutionStatus.CANCELLED,
          cancelRequested: true,
        },
        {
          id: 'exec-2',
          status: ExecutionStatus.CANCELLED,
          cancelRequested: true,
        },
      ]);

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        refresh: true,
        items: [
          {
            operation: 'update',
            document: {
              id: 'exec-1',
              status: ExecutionStatus.CANCELLED,
              cancelRequested: true,
            },
            retryOnConflict: 3,
          },
          {
            operation: 'update',
            document: {
              id: 'exec-2',
              status: ExecutionStatus.CANCELLED,
              cancelRequested: true,
            },
            retryOnConflict: 3,
          },
        ],
      });
    });

    it('should handle empty array without making ES call', async () => {
      await repository.bulkUpdateWorkflowExecutions([]);

      expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    });

    it('should throw error if execution ID is missing', async () => {
      await expect(
        repository.bulkUpdateWorkflowExecutions([
          {
            id: '',
            status: ExecutionStatus.CANCELLED,
          },
        ])
      ).rejects.toThrow('Workflow execution ID is required for bulk update');

      expect(workflowExecutionsDataClient.bulk).not.toHaveBeenCalled();
    });

    it('resolves when all items succeed', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1' }, { id: 'exec-2' }],
        })
      );

      await expect(
        repository.bulkUpdateWorkflowExecutions([
          { id: 'exec-1', status: ExecutionStatus.CANCELLED },
          { id: 'exec-2', status: ExecutionStatus.CANCELLED },
        ])
      ).resolves.toBeUndefined();

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalled();
    });

    it('throws when the bulk response contains errors', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            { id: 'exec-1' },
            {
              id: 'exec-2',
              error: { type: 'document_missing_exception', reason: 'document missing' },
            },
          ],
        })
      );

      await expect(
        repository.bulkUpdateWorkflowExecutions([
          { id: 'exec-1', status: ExecutionStatus.CANCELLED },
          { id: 'exec-2', status: ExecutionStatus.CANCELLED },
        ])
      ).rejects.toThrow('Bulk update failed for 1 of 2 workflow executions');
    });
  });

  describe('findNonTerminalExecutionIdsByWorkflowIdPage', () => {
    const baseSearchExpectation = {
      query: {
        bool: {
          filter: [
            { term: { workflowId: 'wf-1' } },
            { term: { spaceId: 'default' } },
            {
              terms: {
                status: NonTerminalExecutionStatuses,
              },
            },
          ],
        },
      },
      _source: ['id'],
      sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
      track_total_hits: true,
    };

    it('should search without search_after on the first page', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [
              {
                _id: 'a',
                _source: { id: 'exec-a' },
                sort: ['2024-01-01T00:00:00.000Z', 'exec-a'],
              },
            ],
            total: { value: 1, relation: 'eq' },
          },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
      });

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        ...baseSearchExpectation,
        size: 10,
      });
      expect(result).toEqual({
        results: ['exec-a'],
        total: 1,
        nextSearchAfter: undefined,
      });
    });

    it('should cap size at 10000 for ES max_result_window', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 50_000,
      });

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        ...baseSearchExpectation,
        size: 10000,
      });
    });

    it('should pass search_after when continuing pagination', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      const searchAfter = ['2024-01-01T00:00:00.000Z', 'exec-a'] as const;

      await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
        searchAfter: [...searchAfter],
      });

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        ...baseSearchExpectation,
        size: 10,
        search_after: [...searchAfter],
      });
    });

    it('should omit search_after when searchAfter is an empty array', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: { value: 0, relation: 'eq' } },
        })
      );

      await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
        searchAfter: [],
      });

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        ...baseSearchExpectation,
        size: 10,
      });
    });

    it('should return nextSearchAfter when the page is full', async () => {
      const lastSort = ['2024-01-02T00:00:00.000Z', 'exec-b'] as const;
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [
              {
                _id: 'a',
                _source: { id: 'exec-a' },
                sort: ['2024-01-01T00:00:00.000Z', 'exec-a'],
              },
              {
                _id: 'b',
                _source: { id: 'exec-b' },
                sort: [...lastSort],
              },
            ],
            total: { value: 5, relation: 'eq' },
          },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 2,
      });

      expect(result.results).toEqual(['exec-a', 'exec-b']);
      expect(result.total).toBe(5);
      expect(result.nextSearchAfter).toEqual([...lastSort]);
    });

    it('should not return nextSearchAfter when the page is not full', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [
              {
                _id: 'a',
                _source: { id: 'exec-a' },
                sort: ['2024-01-01T00:00:00.000Z', 'exec-a'],
              },
            ],
            total: { value: 1, relation: 'eq' },
          },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
      });

      expect(result.results).toEqual(['exec-a']);
      expect(result.nextSearchAfter).toBeUndefined();
    });

    it('should fall back to _id when _source.id is missing', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [
              {
                _id: 'exec-from-id',
                _source: {},
                sort: ['2024-01-01T00:00:00.000Z', 'exec-from-id'],
              },
            ],
            total: { value: 1, relation: 'eq' },
          },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
      });

      expect(result.results).toEqual(['exec-from-id']);
    });

    it('should parse total when returned as a number', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [], total: 0 },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
      });

      expect(result.total).toBe(0);
    });

    it('should default total to 0 when total is missing', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [] },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 10,
      });

      expect(result.total).toBe(0);
    });

    it('should not set nextSearchAfter when the last hit has no sort values', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [
              { _id: 'a', _source: { id: 'exec-a' } },
              { _id: 'b', _source: { id: 'exec-b' } },
            ],
            total: { value: 2, relation: 'eq' },
          },
        })
      );

      const result = await repository.findNonTerminalExecutionIdsByWorkflowIdPage({
        spaceId: 'default',
        workflowId: 'wf-1',
        size: 2,
      });

      expect(result.results).toEqual(['exec-a', 'exec-b']);
      expect(result.nextSearchAfter).toBeUndefined();
    });
  });

  describe('countExecutionsByConcurrencyGroupAndStatuses', () => {
    it('issues _count with the same bool filter query and returns count', async () => {
      workflowExecutionsDataClient.count.mockResolvedValue(
        asCountResponse({ count: 4, _shards: { total: 1, successful: 1, failed: 0 } })
      );

      const result = await repository.countExecutionsByConcurrencyGroupAndStatuses(
        'group-a',
        'default',
        [ExecutionStatus.PENDING, ExecutionStatus.RUNNING],
        'exclude-id'
      );

      expect(workflowExecutionsDataClient.count).toHaveBeenCalledWith({
        query: {
          bool: {
            filter: [
              { term: { concurrencyGroupKey: 'group-a' } },
              { term: { spaceId: 'default' } },
              { terms: { status: [ExecutionStatus.PENDING, ExecutionStatus.RUNNING] } },
              {
                bool: {
                  must_not: [{ term: { id: 'exclude-id' } }],
                },
              },
            ],
          },
        },
      });
      expect(workflowExecutionsDataClient.search).not.toHaveBeenCalled();
      expect(result).toBe(4);
    });
  });

  describe('getOldestQueuedExecutionIdByConcurrencyGroup', () => {
    it('searches for the oldest queued execution with stable FIFO sort', async () => {
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: {
            hits: [{ _id: 'exec-oldest', _source: { id: 'exec-oldest' } }],
          },
        })
      );

      const result = await repository.getOldestQueuedExecutionIdByConcurrencyGroup(
        'group-a',
        'default'
      );

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith({
        size: 1,
        query: {
          bool: {
            filter: [
              { term: { concurrencyGroupKey: 'group-a' } },
              { term: { spaceId: 'default' } },
              { term: { status: ExecutionStatus.QUEUED } },
            ],
          },
        },
        _source: ['id'],
        sort: [{ createdAt: { order: 'asc' } }, { id: { order: 'asc' } }],
      });
      expect(result).toBe('exec-oldest');
    });
  });

  describe('getQueuedConcurrencyGroups', () => {
    it('returns each queued group with the settings of its oldest queued execution', async () => {
      const concurrency = { key: 'group-a', strategy: 'queue', max: 2 };
      const oldestHit = (source: Record<string, unknown>) => ({
        oldest: { hits: { hits: [{ _id: 'exec', _source: source }] } },
      });
      workflowExecutionsDataClient.search.mockResolvedValue(
        asSearchResponse({
          hits: { hits: [] },
          aggregations: {
            groups: {
              buckets: [
                oldestHit({
                  spaceId: 'default',
                  concurrencyGroupKey: 'group-a',
                  workflowDefinition: { settings: { concurrency } },
                }),
                oldestHit({ spaceId: 'default', concurrencyGroupKey: 'group-b' }),
              ],
            },
          },
        })
      );

      const result = await repository.getQueuedConcurrencyGroups();

      expect(workflowExecutionsDataClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          size: 0,
          query: { bool: { filter: [{ term: { status: ExecutionStatus.QUEUED } }] } },
        })
      );
      expect(result).toEqual([
        { spaceId: 'default', concurrencyGroupKey: 'group-a', concurrencySettings: concurrency },
      ]);
    });
  });

  describe('tryCasPromoteQueuedWorkflowExecutionToPending', () => {
    it('returns true when the bulk updater flips queued → pending', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1', index: '.workflows-executions', result: 'updated' }],
        })
      );

      const result = await repository.tryCasPromoteQueuedWorkflowExecutionToPending({
        workflowExecutionId: 'exec-1',
        spaceId: 'default',
      });

      expect(result).toBe(true);
      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          refresh: 'wait_for',
          items: [
            expect.objectContaining({
              operation: 'update',
              documentId: 'exec-1',
              sourceFields: ['status', 'spaceId'],
              retryOnConflict: 3,
              updater: expect.any(Function),
            }),
          ],
        })
      );

      const bulkItem = workflowExecutionsDataClient.bulk.mock.calls[0][0].items[0];
      expect(isBulkUpdaterItem(bulkItem)).toBe(true);
      if (!isBulkUpdaterItem(bulkItem)) {
        throw new Error('expected bulk updater item');
      }
      expect(
        bulkItem.updater({ status: ExecutionStatus.QUEUED, spaceId: 'default' } as never)
      ).toEqual({ status: ExecutionStatus.PENDING });
      expect(
        bulkItem.updater({ status: ExecutionStatus.RUNNING, spaceId: 'default' } as never)
      ).toBe('noop');
    });

    it('uses the refresh the caller asks for', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1', index: '.workflows-executions', result: 'updated' }],
        })
      );

      await repository.tryCasPromoteQueuedWorkflowExecutionToPending({
        workflowExecutionId: 'exec-1',
        spaceId: 'default',
        refresh: true,
      });

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({ refresh: true })
      );
    });

    it('returns false when the execution is no longer queued (noop)', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1', index: '.workflows-executions', result: 'noop' }],
        })
      );

      const result = await repository.tryCasPromoteQueuedWorkflowExecutionToPending({
        workflowExecutionId: 'exec-1',
        spaceId: 'default',
      });

      expect(result).toBe(false);
    });

    it('throws when version conflicts outlast the retries so the promote never landed', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            {
              id: 'exec-1',
              index: '.workflows-executions',
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'version conflict',
              },
            },
          ],
        })
      );

      await expect(
        repository.tryCasPromoteQueuedWorkflowExecutionToPending({
          workflowExecutionId: 'exec-1',
          spaceId: 'default',
        })
      ).rejects.toThrow('Version conflict promoting queued workflow execution exec-1');
    });

    it('returns false when the execution document is not found', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            {
              id: 'exec-missing',
              index: '',
              error: {
                type: 'document_missing_exception',
                reason: '[_doc][exec-missing]: document missing',
              },
            },
          ],
        })
      );

      const result = await repository.tryCasPromoteQueuedWorkflowExecutionToPending({
        workflowExecutionId: 'exec-missing',
        spaceId: 'default',
      });

      expect(result).toBe(false);
    });
  });

  describe('tryRevertResumeContext', () => {
    const params = {
      workflowExecutionId: 'exec-1',
      spaceId: 'default',
      resumedBy: 'analyst',
      resumedAt: '2026-10-20T16:00:48.350Z',
      previousContext: {
        resumeInput: null,
        resumedBy: 'earlier-analyst',
        resumedAt: '2026-10-19T09:00:00.000Z',
        pendingInteractiveResume: false,
      },
    };
    const pendingDoc = (overrides: Record<string, unknown> = {}) => ({
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      context: {
        inputs: { a: 1 },
        resumeInput: { approved: false },
        resumedBy: 'analyst',
        resumedAt: '2026-10-20T16:00:48.350Z',
        pendingInteractiveResume: true,
        ...overrides,
      },
    });
    /** Runs the updater against each document, as the bulk helper does across conflict retries. */
    const mockBulkRunningUpdater = (result: 'updated' | 'noop', ...docs: unknown[]) =>
      workflowExecutionsDataClient.bulk.mockImplementation(async ({ items }) => {
        const [item] = items;
        if (!isBulkUpdaterItem(item)) {
          throw new Error('expected bulk updater item');
        }
        docs.forEach((doc) => item.updater(doc as never));
        return asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1', index: '.workflows-executions', result }],
        });
      });

    it('restores the context values the response replaced', async () => {
      mockBulkRunningUpdater('updated', pendingDoc());

      await expect(repository.tryRevertResumeContext(params)).resolves.toBe('reverted');

      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        refresh: false,
        items: [
          expect.objectContaining({
            operation: 'update',
            documentId: 'exec-1',
            sourceFields: ['spaceId', 'status', 'context'],
            retryOnConflict: 3,
          }),
        ],
      });
      const [item] = workflowExecutionsDataClient.bulk.mock.calls[0][0].items;
      if (!isBulkUpdaterItem(item)) {
        throw new Error('expected bulk updater item');
      }
      expect(item.updater(pendingDoc() as never)).toEqual({
        context: {
          resumeInput: null,
          resumeInputStepExecutionId: null,
          resumeInputStepResumedAt: null,
          resumedBy: 'earlier-analyst',
          resumedAt: '2026-10-19T09:00:00.000Z',
          pendingInteractiveResume: false,
        },
      });
    });

    it('writes nulls for the values that were absent before the response', async () => {
      mockBulkRunningUpdater('updated', pendingDoc());

      await repository.tryRevertResumeContext({ ...params, previousContext: undefined });

      const [item] = workflowExecutionsDataClient.bulk.mock.calls[0][0].items;
      if (!isBulkUpdaterItem(item)) {
        throw new Error('expected bulk updater item');
      }
      expect(item.updater(pendingDoc() as never)).toEqual({
        context: {
          resumeInput: null,
          resumeInputStepExecutionId: null,
          resumeInputStepResumedAt: null,
          resumedBy: null,
          resumedAt: null,
          pendingInteractiveResume: null,
        },
      });
    });

    it.each([
      ['not_pending', 'it is in another space', { ...pendingDoc(), spaceId: 'other' }, params],
      [
        'not_pending',
        'the response was never written',
        pendingDoc({ resumedAt: 'earlier', resumedBy: 'earlier-analyst' }),
        params,
      ],
      ['not_pending', 'another responder wrote it', pendingDoc({ resumedBy: 'other' }), params],
      ['consumed', 'a runner took the response', pendingDoc({ resumeInput: null }), params],
      [
        'consumed',
        'a runner marked the response as taken',
        pendingDoc({ resumeInputTakenFor: '2026-10-20T16:00:48.350Z' }),
        params,
      ],
      [
        'in_flight',
        'a runner is processing the execution',
        { ...pendingDoc(), status: ExecutionStatus.RUNNING },
        params,
      ],
      [
        'conflict',
        'an earlier response was still pending',
        pendingDoc(),
        { ...params, previousContext: { resumeInput: { approved: true } } },
      ],
    ])('returns %s without writing when %s', async (expected, _, doc, revertParams) => {
      mockBulkRunningUpdater('noop', doc);

      await expect(repository.tryRevertResumeContext(revertParams)).resolves.toBe(expected);
    });

    it('reverts the response of a terminated execution that never consumed it', async () => {
      mockBulkRunningUpdater('updated', { ...pendingDoc(), status: ExecutionStatus.CANCELLED });

      await expect(repository.tryRevertResumeContext(params)).resolves.toBe('reverted');
    });

    it('lets the last updater run decide after a version conflict', async () => {
      mockBulkRunningUpdater('noop', pendingDoc(), pendingDoc({ resumeInput: null }));

      await expect(repository.tryRevertResumeContext(params)).resolves.toBe('consumed');
    });

    it.each([
      ['document_missing_exception', 'not_found'],
      ['version_conflict_engine_exception', 'conflict'],
    ])('maps a %s item error to %s', async (type, expected) => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [{ id: 'exec-1', index: '.workflows-executions', error: { type, reason: type } }],
        })
      );

      await expect(repository.tryRevertResumeContext(params)).resolves.toBe(expected);
    });

    it('throws on an unexpected item error', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            {
              id: 'exec-1',
              index: '.workflows-executions',
              error: { type: 'es_rejected_execution_exception', reason: 'queue full' },
            },
          ],
        })
      );

      await expect(repository.tryRevertResumeContext(params)).rejects.toThrow(
        'Bulk updater write failed for exec-1'
      );
    });
  });

  describe('tryTakeResumeInput', () => {
    const ref = {
      workflowExecutionId: 'exec-1',
      spaceId: 'default',
      resumedBy: 'analyst',
      resumedAt: '2026-10-20T16:00:48.350Z',
    };
    const storedDoc = (overrides: Record<string, unknown> = {}) => ({
      spaceId: 'default',
      context: {
        resumeInput: { approved: false },
        resumedBy: 'analyst',
        resumedAt: '2026-10-20T16:00:48.350Z',
        ...overrides,
      },
    });
    const mockBulkRunningUpdater = (
      result: 'updated' | 'noop',
      ...docs: unknown[]
    ): Array<unknown> => {
      const patches: unknown[] = [];
      workflowExecutionsDataClient.bulk.mockImplementation(async ({ items }) => {
        const [item] = items;
        if (!isBulkUpdaterItem(item)) {
          throw new Error('expected bulk updater item');
        }
        patches.push(...docs.map((doc) => item.updater(doc as never)));
        return asBulkResponse({
          errors: false,
          items: [{ id: 'exec-1', index: '.workflows-executions', result }],
        });
      });
      return patches;
    };

    it('refuses the previous answer when a timeout advanced the current step before the take', async () => {
      const patches = mockBulkRunningUpdater('noop', {
        ...storedDoc({
          resumeInputStepExecutionId: 'first',
          resumeInputStepResumedAt: ref.resumedAt,
        }),
        currentNodeId: 'second',
      });
      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(false);
      expect(patches).toEqual(['noop']);
    });

    it('takes a newer response written by an older node that retained the previous step tag', async () => {
      const patches = mockBulkRunningUpdater('updated', {
        ...storedDoc({
          resumeInputStepExecutionId: 'first',
          resumeInputStepResumedAt: '2026-10-20T16:00:00.000Z',
        }),
        currentNodeId: 'second',
      });
      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(true);
      expect(patches).toEqual([{ context: { resumeInputTakenFor: ref.resumedAt } }]);
    });

    it('marks the stored response as taken', async () => {
      const patches = mockBulkRunningUpdater('updated', storedDoc());

      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(true);

      expect(patches).toEqual([{ context: { resumeInputTakenFor: ref.resumedAt } }]);
      expect(workflowExecutionsDataClient.bulk).toHaveBeenCalledWith({
        refresh: false,
        items: [
          expect.objectContaining({
            operation: 'update',
            documentId: 'exec-1',
            sourceFields: ['spaceId', 'context', 'currentNodeId', 'scopeStack'],
            retryOnConflict: 3,
          }),
        ],
      });
    });

    it('treats a response an earlier run already marked as taken', async () => {
      const patches = mockBulkRunningUpdater(
        'noop',
        storedDoc({ resumeInputTakenFor: ref.resumedAt })
      );

      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(true);

      expect(patches).toEqual(['noop']);
    });

    it.each([
      ['it was taken back', storedDoc({ resumeInput: null, resumedBy: null, resumedAt: null })],
      ['it was already applied', storedDoc({ resumeInput: null })],
      ['a newer response replaced it', storedDoc({ resumedAt: '2026-10-20T16:05:00.000Z' })],
      ['it is in another space', { ...storedDoc(), spaceId: 'other' }],
    ])('refuses the response when %s', async (_, doc) => {
      mockBulkRunningUpdater('noop', doc);

      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(false);
    });

    it('lets the last updater run decide after a version conflict', async () => {
      mockBulkRunningUpdater('noop', storedDoc(), storedDoc({ resumeInput: null }));

      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(false);
    });

    it('refuses when the execution is gone', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            {
              id: 'exec-1',
              index: '.workflows-executions',
              error: { type: 'document_missing_exception', reason: 'missing' },
            },
          ],
        })
      );

      await expect(repository.tryTakeResumeInput(ref)).resolves.toBe(false);
    });

    it('throws when version conflicts outlast the retries', async () => {
      workflowExecutionsDataClient.bulk.mockResolvedValue(
        asBulkResponse({
          errors: true,
          items: [
            {
              id: 'exec-1',
              index: '.workflows-executions',
              error: { type: 'version_conflict_engine_exception', reason: 'conflict' },
            },
          ],
        })
      );

      await expect(repository.tryTakeResumeInput(ref)).rejects.toThrow(
        'Version conflict taking the resume input of workflow execution exec-1'
      );
    });
  });
});
