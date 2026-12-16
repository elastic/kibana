/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors } from '@elastic/elasticsearch';
import type { ActionsClient, IUnsecuredActionsClient } from '@kbn/actions-plugin/server';
import type { ElasticsearchClient, SecurityServiceStart } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { PublicMethodsOf } from '@kbn/utility-types';
import { ExecutionStatus, ExecutionType } from '@kbn/workflows';
import { computeDefinitionBinding } from '@kbn/workflows/server';
import { workflowsExecutionEngineMock } from '@kbn/workflows-execution-engine/server/mocks';
import { z } from '@kbn/zod/v4';
import { WorkflowsService } from './workflows_management_service';
import { WORKFLOWS_EXECUTIONS_INDEX, WORKFLOWS_STEP_EXECUTIONS_INDEX } from '../../common';
import { ConcurrentScheduleUpdateError } from '../tasks/concurrent_schedule_update_error';

describe('WorkflowsService', () => {
  let service: WorkflowsService;
  let mockEsClient: jest.Mocked<ElasticsearchClient>;
  let mockLogger: ReturnType<typeof loggerMock.create>;
  let mockSecurity: jest.Mocked<SecurityServiceStart>;

  const mockWorkflowDocument = {
    _id: 'test-workflow-id',
    _source: {
      name: 'Test Workflow',
      description: 'A test workflow',
      enabled: true,
      tags: ['test'],
      triggerTypes: [] as string[],
      yaml: 'name: Test Workflow\nenabled: true',
      definition: { name: 'Test Workflow', enabled: true },
      createdBy: 'test-user',
      lastUpdatedBy: 'test-user',
      spaceId: 'default',
      deleted_at: null,
      valid: true,
      created_at: '2023-01-01T00:00:00.000Z',
      updated_at: '2023-01-01T00:00:00.000Z',
    },
  };

  /**
   * A read of the saved document that returns the yaml the last write stored, as a real re-read
   * does. The scheduler only binds a save to the document it finds still holding that save's yaml.
   */
  const readBackAfterWrite =
    (hit: { _id: string; _source: Record<string, unknown> }) => async () => {
      const written = mockEsClient.index.mock.calls.at(-1)?.[0] as { document?: { yaml?: string } };
      return {
        hits: {
          hits: [{ ...hit, _source: { ...hit._source, yaml: written?.document?.yaml } }],
        },
      } as any;
    };

  beforeEach(async () => {
    mockEsClient = {
      indices: {
        exists: jest.fn().mockResolvedValue(false),
        create: jest.fn().mockResolvedValue({}),
        putMapping: jest.fn().mockResolvedValue({}),
        getIndexTemplate: jest.fn().mockRejectedValue(
          new errors.ResponseError({
            statusCode: 404,
            body: {},
            headers: {},
            meta: {} as any,
            warnings: [],
          })
        ),
        putIndexTemplate: jest.fn().mockResolvedValue({}),
        getAlias: jest.fn().mockRejectedValue(
          new errors.ResponseError({
            statusCode: 404,
            body: {},
            headers: {},
            meta: {} as any,
            warnings: [],
          })
        ),
        putAlias: jest.fn().mockResolvedValue({}),
        get: jest.fn().mockResolvedValue({}),
        simulateIndexTemplate: jest.fn().mockResolvedValue({
          template: { mappings: {} },
        }),
      },
      search: jest.fn().mockResolvedValue({
        hits: { hits: [], total: { value: 0 } },
        aggregations: {},
      }),
      openPointInTime: jest.fn().mockResolvedValue({ id: 'pit-123' }),
      closePointInTime: jest.fn().mockResolvedValue({ succeeded: true, num_freed: 1 }),
      get: jest.fn(),
      index: jest.fn().mockResolvedValue({ _id: 'test-id' }),
      update: jest.fn().mockResolvedValue({ _id: 'test-id' }),
      delete: jest.fn().mockResolvedValue({ _id: 'test-id' }),
      deleteByQuery: jest.fn().mockResolvedValue({ deleted: 0 }),
      bulk: jest.fn().mockResolvedValue({ items: [] }),
    } as any;

    mockLogger = loggerMock.create();
    mockLogger.error = jest.fn();

    const mockGetActionsClient = jest.fn().mockResolvedValue({
      getAll: jest.fn().mockResolvedValue([]),
      execute: jest.fn(),
      bulkEnqueueExecution: jest.fn(),
    } as unknown as IUnsecuredActionsClient);
    const mockGetActionsClientWithRequest = jest.fn().mockResolvedValue({
      listTypes: jest.fn().mockResolvedValue([]),
      getAll: jest.fn().mockResolvedValue({ data: [] }),
    } as unknown as PublicMethodsOf<ActionsClient>);

    const getCoreStart = jest.fn().mockResolvedValue({
      ...coreMock.createStart(),
      elasticsearch: {
        client: {
          asInternalUser: mockEsClient,
        },
      },
    });

    const getPluginsStart = jest.fn().mockResolvedValue({
      workflowsExecutionEngine: workflowsExecutionEngineMock.createStart(),
      actions: {
        getUnsecuredActionsClient: mockGetActionsClient,
        getActionsClientWithRequest: mockGetActionsClientWithRequest,
      },
      workflowsExtensions: {
        getAllTriggerDefinitions: jest.fn().mockReturnValue([]),
      },
    });

    service = new WorkflowsService(mockLogger, getCoreStart, getPluginsStart);

    mockSecurity = {
      authc: {
        getCurrentUser: jest.fn((request) => ({ username: request.auth.credentials.username })),
      },
    } as any;

    service.setSecurityService(mockSecurity);

    // Wait for initialization to complete
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  describe('getWorkflow', () => {
    it('should return workflow when found', async () => {
      // Mock the storage adapter search method which is used by get
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [mockWorkflowDocument],
          total: { value: 1 },
        },
      } as any);

      const result = await service.getWorkflow('test-workflow-id', 'default');

      expect(result).toEqual({
        id: 'test-workflow-id',
        name: 'Test Workflow',
        description: 'A test workflow',
        enabled: true,
        yaml: 'name: Test Workflow\nenabled: true',
        definition: { name: 'Test Workflow', enabled: true },
        createdBy: 'test-user',
        lastUpdatedBy: 'test-user',
        valid: true,
        createdAt: '2023-01-01T00:00:00.000Z',
        lastUpdatedAt: '2023-01-01T00:00:00.000Z',
      });

      // The storage adapter uses search internally, not get directly
    });

    it('should return null when workflow not found', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [],
          total: { value: 0 },
        },
      } as any);

      const result = await service.getWorkflow('non-existent-id', 'default');

      expect(result).toBeNull();
    });

    it('should throw error for other ES errors', async () => {
      mockEsClient.search.mockRejectedValue({ statusCode: 500, message: 'Server error' });

      await expect(service.getWorkflow('test-id', 'default')).rejects.toMatchObject({
        statusCode: 500,
        message: 'Server error',
      });
    });
  });

  describe('getWorkflowsSubscribedToTrigger', () => {
    it('should return enabled workflows in space that have the trigger type', async () => {
      const workflowWithTrigger = {
        _id: 'workflow-with-trigger',
        _source: {
          ...mockWorkflowDocument._source,
          triggerTypes: ['manual', 'cases.updated'],
          name: 'Case workflow',
        },
      };
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [workflowWithTrigger], total: { value: 1 } },
        pit_id: 'pit-123',
      } as any);

      const result = await service.getWorkflowsSubscribedToTrigger('cases.updated', 'default');

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: 'workflow-with-trigger',
        name: 'Case workflow',
        enabled: true,
      });
      expect(mockEsClient.openPointInTime).toHaveBeenCalledWith(
        expect.objectContaining({
          index: expect.stringContaining('workflows'),
          keep_alive: '1m',
        })
      );
      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          pit: { id: 'pit-123', keep_alive: '1m' },
          query: {
            bool: {
              must: [
                { term: { spaceId: 'default' } },
                { term: { enabled: true } },
                { term: { triggerTypes: 'cases.updated' } },
              ],
              must_not: [{ exists: { field: 'deleted_at' } }],
            },
          },
          size: 1000,
          sort: [{ updated_at: { order: 'desc' } }, '_shard_doc'],
        })
      );
      expect(mockEsClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-123' });
    });

    it('should return empty array when no workflows are subscribed', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0 } },
        pit_id: 'pit-123',
      } as any);

      const result = await service.getWorkflowsSubscribedToTrigger('unknown.trigger', 'default');

      expect(result).toEqual([]);
      expect(mockEsClient.openPointInTime).toHaveBeenCalled();
      expect(mockEsClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-123' });
    });

    it('should page with search_after when results exceed page size', async () => {
      // sort is [updated_at, _shard_doc]; _shard_doc is a numeric tie-breaker (we use index for mock)
      const createHit = (id: string, updatedAt: string, shardDoc: number) => ({
        _id: id,
        _source: {
          ...mockWorkflowDocument._source,
          triggerTypes: ['cases.updated'],
          updated_at: updatedAt,
        },
        sort: [updatedAt, shardDoc],
      });
      const page1Hits = Array.from({ length: 1000 }, (_, i) =>
        createHit(`wf-${i}`, '2025-01-02T00:00:00.000Z', i)
      );
      const page2Hits = [createHit('wf-1000', '2025-01-01T00:00:00.000Z', 1000)];

      mockEsClient.search
        .mockResolvedValueOnce({
          hits: { hits: page1Hits, total: { value: 1001 } },
          pit_id: 'pit-123',
        } as any)
        .mockResolvedValueOnce({
          hits: { hits: page2Hits, total: { value: 1001 } },
          pit_id: 'pit-123',
        } as any);

      const result = await service.getWorkflowsSubscribedToTrigger('cases.updated', 'default');

      expect(result).toHaveLength(1001);
      expect(mockEsClient.search).toHaveBeenCalledTimes(2);
      expect(mockEsClient.search).toHaveBeenNthCalledWith(
        1,
        expect.not.objectContaining({ search_after: expect.anything() })
      );
      expect(mockEsClient.search).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          search_after: ['2025-01-02T00:00:00.000Z', 999],
        })
      );
      expect(mockEsClient.closePointInTime).toHaveBeenCalledWith({ id: 'pit-123' });
    });

    it('should return results and log warning when closePointInTime throws in finally', async () => {
      const workflowWithTrigger = {
        _id: 'workflow-with-trigger',
        _source: {
          ...mockWorkflowDocument._source,
          triggerTypes: ['manual', 'cases.updated'],
          name: 'Case workflow',
        },
      };
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [workflowWithTrigger], total: { value: 1 } },
        pit_id: 'pit-123',
      } as any);
      mockEsClient.closePointInTime.mockRejectedValue(new Error('PIT already closed'));

      const result = await service.getWorkflowsSubscribedToTrigger('cases.updated', 'default');

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: 'workflow-with-trigger',
        name: 'Case workflow',
        enabled: true,
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringMatching(/Failed to close PIT pit-123:.*PIT already closed/)
      );
    });

    it('should stop at MAX_PAGES and log warning when result set exceeds cap', async () => {
      const createHit = (id: string, updatedAt: string, shardDoc: number) => ({
        _id: id,
        _source: {
          ...mockWorkflowDocument._source,
          triggerTypes: ['cases.updated'],
          updated_at: updatedAt,
        },
        sort: [updatedAt, shardDoc],
      });
      const fullPageHits = Array.from({ length: 1000 }, (_, i) =>
        createHit(`wf-${i}`, '2025-01-02T00:00:00.000Z', i)
      );
      // Return full pages so hasMore stays true; after MAX_PAGES (50) we stop
      mockEsClient.search.mockResolvedValue({
        hits: { hits: fullPageHits, total: { value: 150000 } },
        pit_id: 'pit-123',
      } as any);

      const result = await service.getWorkflowsSubscribedToTrigger('cases.updated', 'default');

      expect(mockEsClient.search).toHaveBeenCalledTimes(50);
      expect(result).toHaveLength(50000);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringMatching(
          /getWorkflowsSubscribedToTrigger truncated at 50 pages \(50000 workflows\) for trigger cases\.updated in space default/
        )
      );
    });
  });

  describe('getWorkflows', () => {
    it('should return workflows list with pagination', async () => {
      const mockSearchResponse = {
        hits: {
          hits: [mockWorkflowDocument],
          total: { value: 1 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockSearchResponse as any);

      const result = await service.getWorkflows({ size: 10, page: 1 }, 'default');

      expect(result).toEqual({
        page: 1,
        size: 10,
        total: 1,
        results: [
          {
            id: 'test-workflow-id',
            name: 'Test Workflow',
            description: 'A test workflow',
            enabled: true,
            yaml: 'name: Test Workflow\nenabled: true',
            definition: { name: 'Test Workflow', enabled: true },
            createdBy: 'test-user',
            lastUpdatedBy: 'test-user',
            valid: true,
            createdAt: '2023-01-01T00:00:00.000Z',
            lastUpdatedAt: '2023-01-01T00:00:00.000Z',
          },
        ],
      });

      expect(mockEsClient.search).toHaveBeenCalledWith({
        size: 10,
        from: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [
              { term: { spaceId: 'default' } },
              {
                bool: {
                  must_not: {
                    exists: { field: 'deleted_at' },
                  },
                },
              },
            ],
          },
        },
        sort: [{ updated_at: { order: 'desc' } }],
        track_total_hits: true,
      });
    });

    it('should filter by enabled status', async () => {
      const mockSearchResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockSearchResponse as any);

      await service.getWorkflows({ size: 10, page: 1, enabled: [true] }, 'default');

      expect(mockEsClient.search).toHaveBeenCalledWith({
        size: 10,
        from: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [
              { term: { spaceId: 'default' } },
              {
                bool: {
                  must_not: {
                    exists: { field: 'deleted_at' },
                  },
                },
              },
              { terms: { enabled: [true] } },
            ],
          },
        },
        sort: [{ updated_at: { order: 'desc' } }],
        track_total_hits: true,
      });
    });

    it('should filter by tags', async () => {
      const mockSearchResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockSearchResponse as any);

      await service.getWorkflows({ size: 10, page: 1, tags: ['test', 'production'] }, 'default');

      expect(mockEsClient.search).toHaveBeenCalledWith({
        size: 10,
        from: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [
              { term: { spaceId: 'default' } },
              {
                bool: {
                  must_not: {
                    exists: { field: 'deleted_at' },
                  },
                },
              },
              { terms: { tags: ['test', 'production'] } },
            ],
          },
        },
        sort: [{ updated_at: { order: 'desc' } }],
        track_total_hits: true,
      });
    });

    it('should filter by query text', async () => {
      const mockSearchResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockSearchResponse as any);

      await service.getWorkflows({ size: 10, page: 1, query: 'test query' }, 'default');

      expect(mockEsClient.search).toHaveBeenCalledWith({
        size: 10,
        from: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [
              { term: { spaceId: 'default' } },
              {
                bool: {
                  must_not: {
                    exists: { field: 'deleted_at' },
                  },
                },
              },
              {
                bool: {
                  should: [
                    // Exact phrase matching with boost (text fields only)
                    {
                      multi_match: {
                        query: 'test query',
                        fields: ['name^3', 'description^2'],
                        type: 'phrase',
                        boost: 3,
                      },
                    },
                    // Word-level matching (all fields)
                    {
                      multi_match: {
                        query: 'test query',
                        fields: ['name^2', 'description', 'tags'],
                        type: 'best_fields',
                        boost: 2,
                      },
                    },
                    // Prefix matching for partial word matches (text fields only)
                    {
                      multi_match: {
                        query: 'test query',
                        fields: ['name^2', 'description'],
                        type: 'phrase_prefix',
                        boost: 1.5,
                      },
                    },
                    // Wildcard matching for more flexible partial matches
                    {
                      bool: {
                        should: [
                          {
                            wildcard: {
                              'name.keyword': {
                                value: '*test query*',
                                case_insensitive: true,
                                boost: 1,
                              },
                            },
                          },
                          {
                            wildcard: {
                              'description.keyword': {
                                value: '*test query*',
                                case_insensitive: true,
                                boost: 0.5,
                              },
                            },
                          },
                          {
                            wildcard: {
                              tags: {
                                value: '*test query*',
                                case_insensitive: true,
                                boost: 0.5,
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
        sort: [{ updated_at: { order: 'desc' } }],
        track_total_hits: true,
      });
    });

    describe('with execution history', () => {
      const mockExecutionResponse = {
        aggregations: {
          workflows: {
            buckets: [
              {
                key: 'test-workflow-id',
                recent_executions: {
                  hits: {
                    hits: [
                      {
                        _source: {
                          id: 'execution-1',
                          workflowId: 'test-workflow-id',
                          status: 'completed',
                          startedAt: '2023-01-01T10:00:00.000Z',
                          finishedAt: '2023-01-01T10:05:00.000Z',
                          workflowDefinition: { name: 'Test Workflow' },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      };

      it('should not include execution history when includeExecutionHistory is false', async () => {
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };
        // First call for workflows, second call for execution history
        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockResolvedValueOnce(mockExecutionResponse as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: false,
        });

        expect(result.results[0].history).toEqual(undefined);

        // First call for workflows, second call for execution history
        expect(mockEsClient.search).toHaveBeenCalledTimes(1);
      });

      it('should include execution history when workflows have executions', async () => {
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        // First call for workflows, second call for execution history
        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockResolvedValueOnce(mockExecutionResponse as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history).toHaveLength(1);
        expect(result.results[0].history?.[0]).toEqual({
          id: 'execution-1',
          workflowId: 'test-workflow-id',
          workflowName: 'Test Workflow',
          status: 'completed',
          startedAt: '2023-01-01T10:00:00.000Z',
          finishedAt: '2023-01-01T10:05:00.000Z',
          duration: 300000, // 5 minutes in milliseconds
        });

        // Verify execution history query
        expect(mockEsClient.search).toHaveBeenCalledTimes(2);
        expect(mockEsClient.search).toHaveBeenNthCalledWith(2, {
          index: WORKFLOWS_EXECUTIONS_INDEX,
          size: 0,
          query: {
            bool: {
              must: [
                { terms: { workflowId: ['test-workflow-id'] } },
                {
                  bool: {
                    should: [
                      { term: { spaceId: 'default' } },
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
                size: 1,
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
      });

      it('should handle workflows without execution history', async () => {
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        const mockEmptyExecutionResponse = {
          aggregations: {
            workflows: {
              buckets: [],
            },
          },
        };

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockResolvedValueOnce(mockEmptyExecutionResponse as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history).toEqual([]);
      });

      it('should handle execution history with missing finishedAt', async () => {
        const mockExecutionResponseWithoutFinishedAt = {
          aggregations: {
            workflows: {
              buckets: [
                {
                  key: 'test-workflow-id',
                  recent_executions: {
                    hits: {
                      hits: [
                        {
                          _source: {
                            id: 'execution-1',
                            workflowId: 'test-workflow-id',
                            status: 'running',
                            startedAt: '2023-01-01T10:00:00.000Z',
                            finishedAt: null,
                            workflowDefinition: { name: 'Test Workflow' },
                          },
                        },
                      ],
                    },
                  },
                },
              ],
            },
          },
        };

        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockResolvedValueOnce(mockExecutionResponseWithoutFinishedAt as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history?.[0]).toEqual({
          id: 'execution-1',
          workflowId: 'test-workflow-id',
          workflowName: 'Test Workflow',
          status: 'running',
          startedAt: '2023-01-01T10:00:00.000Z',
          finishedAt: '2023-01-01T10:00:00.000Z', // Falls back to startedAt
          duration: null,
        });
      });

      it('should handle multiple workflows with mixed execution history', async () => {
        const mockWorkflowDocument2 = {
          _id: 'test-workflow-id-2',
          _source: {
            ...mockWorkflowDocument._source,
            name: 'Test Workflow 2',
          },
        };

        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument, mockWorkflowDocument2],
            total: { value: 2 },
          },
        };

        const mockMixedExecutionResponse = {
          aggregations: {
            workflows: {
              buckets: [
                {
                  key: 'test-workflow-id',
                  recent_executions: {
                    hits: {
                      hits: [
                        {
                          _source: {
                            id: 'execution-1',
                            workflowId: 'test-workflow-id',
                            status: 'completed',
                            startedAt: '2023-01-01T10:00:00.000Z',
                            finishedAt: '2023-01-01T10:05:00.000Z',
                            workflowDefinition: { name: 'Test Workflow' },
                          },
                        },
                      ],
                    },
                  },
                },
                // test-workflow-id-2 has no executions (not in buckets)
              ],
            },
          },
        };

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockResolvedValueOnce(mockMixedExecutionResponse as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results).toHaveLength(2);
        expect(result.results[0].history).toHaveLength(1);
        expect(result.results[1].history).toEqual([]);
      });

      it('should handle execution history fetch errors gracefully', async () => {
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockRejectedValueOnce(new Error('Execution search failed'));

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history).toEqual([]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          'Failed to fetch recent executions for workflows: Error: Execution search failed'
        );
      });

      it('should not log error when index_not_found_exception occurs (expected behavior)', async () => {
        mockLogger.error.mockClear();
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        const indexNotFoundError = new errors.ResponseError({
          statusCode: 404,
          body: {
            error: {
              type: 'index_not_found_exception',
              reason: 'no such index [.workflows-executions]',
            },
          },
          headers: {},
          meta: {} as any,
          warnings: [],
        });

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockRejectedValueOnce(indexNotFoundError);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history).toEqual([]);
        expect(mockLogger.error).not.toHaveBeenCalled();
      });

      it('should log error when non-index_not_found_exception errors occur', async () => {
        mockLogger.error.mockClear();
        const mockSearchResponse = {
          hits: {
            hits: [mockWorkflowDocument],
            total: { value: 1 },
          },
        };

        const otherError = new errors.ResponseError({
          statusCode: 500,
          body: {
            error: {
              type: 'internal_server_error',
              reason: 'Internal server error',
            },
          },
          headers: {},
          meta: {} as any,
          warnings: [],
        });

        mockEsClient.search
          .mockResolvedValueOnce(mockSearchResponse as any)
          .mockRejectedValueOnce(otherError);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results[0].history).toEqual([]);
        expect(mockLogger.error).toHaveBeenCalledWith(
          expect.stringContaining('Failed to fetch recent executions for workflows')
        );
      });

      it('should not fetch execution history for empty workflow list', async () => {
        const mockSearchResponse = {
          hits: {
            hits: [],
            total: { value: 0 },
          },
        };

        mockEsClient.search.mockResolvedValueOnce(mockSearchResponse as any);

        const result = await service.getWorkflows({ size: 10, page: 1 }, 'default', {
          includeExecutionHistory: true,
        });

        expect(result.results).toEqual([]);
        expect(mockEsClient.search).toHaveBeenCalledTimes(1); // Only workflows search, no execution search
      });
    });
  });

  describe('getWorkflowsByIds', () => {
    it('should return workflows matching the given IDs and spaceId', async () => {
      const doc1 = {
        _id: 'w-1',
        _source: { ...mockWorkflowDocument._source, name: 'Workflow One' },
      };
      const doc2 = {
        _id: 'w-2',
        _source: { ...mockWorkflowDocument._source, name: 'Workflow Two' },
      };

      mockEsClient.search.mockResolvedValueOnce({
        hits: { hits: [doc1, doc2], total: { value: 2 } },
      } as any);

      const result = await service.getWorkflowsByIds(['w-1', 'w-2'], 'default');

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('w-1');
      expect(result[1].id).toBe('w-2');

      const searchCall = mockEsClient.search.mock.calls[0][0] as Record<string, unknown>;
      const query = searchCall.query as { bool: { must: unknown[]; must_not: unknown[] } };
      expect(query.bool.must).toEqual(
        expect.arrayContaining([
          { ids: { values: ['w-1', 'w-2'] } },
          { term: { spaceId: 'default' } },
        ])
      );
      expect(query.bool.must_not).toEqual([{ exists: { field: 'deleted_at' } }]);
    });

    it('should return empty array when given no IDs', async () => {
      const result = await service.getWorkflowsByIds([], 'default');

      expect(result).toEqual([]);
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('should return only found workflows when some IDs are missing', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: 'w-1', _source: { ...mockWorkflowDocument._source, name: 'Found' } }],
          total: { value: 1 },
        },
      } as any);

      const result = await service.getWorkflowsByIds(['w-1', 'w-missing'], 'default');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('w-1');
    });
  });

  describe('getWorkflowsSourceByIds', () => {
    it('should return matching workflows for existing IDs', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: 'w-1', _source: { name: 'Existing One' } }],
        },
      } as any);

      const result = await service.getWorkflowsSourceByIds(['w-1', 'w-new'], 'my-space', ['name']);

      expect(result).toEqual([expect.objectContaining({ id: 'w-1', name: 'Existing One' })]);

      const searchCall = mockEsClient.search.mock.calls[0][0] as Record<string, unknown>;
      const query = searchCall.query as { bool: { must: unknown[]; must_not: unknown[] } };
      expect(query.bool.must).toEqual(
        expect.arrayContaining([
          { ids: { values: ['w-1', 'w-new'] } },
          { term: { spaceId: 'my-space' } },
        ])
      );
      expect(query.bool.must_not).toEqual([{ exists: { field: 'deleted_at' } }]);
      expect(searchCall._source).toEqual(['name']);
    });

    it('should default _source to true when source parameter is omitted', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _id: 'w-1', _source: { name: 'Workflow' } }],
        },
      } as any);

      await service.getWorkflowsSourceByIds(['w-1'], 'default');

      const searchCall = mockEsClient.search.mock.calls[0][0] as Record<string, unknown>;
      expect(searchCall._source).toBe(true);
    });

    it('should return empty array when no IDs exist', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: { hits: [] },
      } as any);

      const result = await service.getWorkflowsSourceByIds(['w-1'], 'default', ['name']);

      expect(result).toEqual([]);
    });

    it('should return empty array when given no IDs', async () => {
      const result = await service.getWorkflowsSourceByIds([], 'default');

      expect(result).toEqual([]);
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });
  });

  describe('createWorkflow', () => {
    it('should create workflow with valid yaml successfully', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const workflowCommand = {
        yaml: `
name: dummy workflow
triggers:
  - type: manual
steps:
  - type: console
    name: first-step
    with:
      message: "Hello, world!"
`,
      };

      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      const result = await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(result.name).toBe('dummy workflow');
      expect(result.enabled).toBe(true);
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'dummy workflow',
            enabled: true,
            yaml: workflowCommand.yaml,
            createdBy: 'test-user',
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('should create workflow with invalid yaml and set valid to false', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const workflowCommand = {
        yaml: 'name: invalid workflow\nenabled: true\ntriggers:\n  - type: invalid-trigger-type',
      };

      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      const result = await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(result.name).toBe('Untitled workflow');
      expect(result.enabled).toBe(false);
      expect(result.valid).toBe(false);
      expect(result.definition).toBeNull();
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          index: '.workflows-workflows',
        })
      );
    });

    it('binds the scheduled task to the yaml it saved', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);
      const yaml = `
name: scheduled workflow
enabled: true
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;
      const mockRequest = { auth: { credentials: { username: 'test-user' } } } as any;
      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      await service.createWorkflow({ yaml }, 'default', mockRequest);

      expect(mockTaskScheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
        expect.any(String),
        'default',
        expect.objectContaining({ type: 'scheduled' }),
        mockRequest,
        computeDefinitionBinding({ yaml })
      );
    });

    it('does not schedule triggers when workflow is disabled', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const workflowCommand = {
        yaml: `
name: disabled scheduled workflow
enabled: false
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
      };

      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('does not schedule triggers when workflow is invalid', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const workflowCommand = {
        yaml: 'name: invalid workflow\nenabled: true\ntriggers:\n  - type: invalid-trigger-type',
      };

      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('should create workflow with custom ID when provided', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const customId = 'workflow-12345678-abcd-1234-abcd-123456789abc';
      const workflowCommand = {
        yaml: `
name: Custom ID Workflow
triggers:
  - type: manual
steps:
  - type: console
    name: first-step
    with:
      message: "Hello, world!"`,
        id: customId,
      };

      mockEsClient.search.mockResolvedValue({
        hits: {
          total: { value: 0 },
          hits: [],
        },
      } as any);
      mockEsClient.index.mockResolvedValue({ _id: customId } as any);

      const result = await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(result.id).toBe(customId);
      expect(result.name).toBe('Custom ID Workflow');
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: customId,
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'Custom ID Workflow',
            enabled: true,
            createdBy: 'test-user',
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('should create workflow with duplicate step names and set valid to false', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const workflowCommand = {
        yaml: `name: duplicate step names workflow
enabled: true
triggers:
  - type: manual
steps:
  - type: console
    name: first-step
    with:
      message: "Hello, world!"
  - type: console
    name: first-step
    with:
      message: "Hello, world!"`,
      };

      mockEsClient.index.mockResolvedValue({ _id: 'new-workflow-id' } as any);

      const result = await service.createWorkflow(workflowCommand, 'default', mockRequest);

      expect(result.name).toBe('duplicate step names workflow');
      expect(result.enabled).toBe(true);
      expect(result.valid).toBe(false);
      expect(result.definition).toBeNull();
      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          index: '.workflows-workflows',
        })
      );
    });
    it('should throw WorkflowConflictError when custom ID already exists', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const existingId = 'workflow-12345678-1234-1234-1234-123456789abc';
      const workflowCommand = {
        yaml: 'name: Duplicate Workflow\nenabled: true\ndefinition:\n  triggers: []',
        id: existingId,
      };

      mockEsClient.search.mockResolvedValue({
        hits: {
          total: { value: 1 },
          hits: [
            {
              _id: existingId,
              _source: {
                name: 'Existing Workflow',
                enabled: true,
                spaceId: 'default',
                yaml: 'name: Existing Workflow',
              },
            },
          ],
        },
      } as any);

      await expect(
        service.createWorkflow(workflowCommand, 'default', mockRequest)
      ).rejects.toMatchObject({
        name: 'WorkflowConflictError',
        message: `Workflow with id '${existingId}' already exists`,
        statusCode: 409,
        workflowId: existingId,
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    it('should throw WorkflowValidationError for ID with uppercase characters', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const invalidId = 'Invalid-ID-Format';
      const workflowCommand = {
        yaml: 'name: Invalid ID Workflow\nenabled: true\ndefinition:\n  triggers: []',
        id: invalidId,
      };

      await expect(
        service.createWorkflow(workflowCommand, 'default', mockRequest)
      ).rejects.toMatchObject({
        name: 'WorkflowValidationError',
        statusCode: 400,
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
      expect(mockEsClient.search).not.toHaveBeenCalled();
    });

    it('should throw WorkflowValidationError for ID with special characters', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const invalidId = 'workflow@invalid.id';
      const workflowCommand = {
        yaml: 'name: Special Chars Workflow\nenabled: true\ndefinition:\n  triggers: []',
        id: invalidId,
      };

      await expect(
        service.createWorkflow(workflowCommand, 'default', mockRequest)
      ).rejects.toMatchObject({
        name: 'WorkflowValidationError',
        statusCode: 400,
      });

      expect(mockEsClient.index).not.toHaveBeenCalled();
    });

    // --- Global uniqueness + TOCTOU regression coverage ---------------------
    //
    // Workflow IDs are intentionally globally unique across the whole index
    // (no per-space prefix) so that a generated "human-readable" ID stays
    // human-readable regardless of which space the user is in. Two changes
    // these tests guard:
    //   1. The duplicate-ID search is no longer space-scoped — a candidate
    //      taken in another space must still be detected.
    //   2. index writes use op_type:'create' so a concurrent writer that
    //      slipped between the precheck and the write surfaces as a 409 the
    //      service can recover from (server-generated → retry; user-supplied
    //      → fail loudly).
    describe('global uniqueness + TOCTOU', () => {
      const mockRequest = {
        auth: { credentials: { username: 'test-user' } },
      } as any;

      const validYaml = `
name: My Workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

      const makeSource = (overrides: Record<string, unknown> = {}) => ({
        name: 'Existing',
        enabled: true,
        spaceId: 'default',
        yaml: 'name: Existing',
        valid: true,
        created_at: '2023-01-01T00:00:00.000Z',
        updated_at: '2023-01-01T00:00:00.000Z',
        createdBy: 'test-user',
        lastUpdatedBy: 'test-user',
        deleted_at: null,
        ...overrides,
      });

      it('produces different IDs for the same base name in two spaces (global uniqueness)', async () => {
        // Space A: nothing in the index yet.
        mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } } as any);
        mockEsClient.index.mockResolvedValueOnce({ _id: 'my-workflow' } as any);

        const resultA = await service.createWorkflow({ yaml: validYaml }, 'space-a', mockRequest);

        // Space B: the same base ID ("my-workflow") is now taken globally,
        // so the resolver must skip it and fall through to "my-workflow-1".
        mockEsClient.search.mockResolvedValueOnce({
          hits: {
            hits: [{ _id: resultA.id, _source: makeSource({ spaceId: 'space-a' }) }],
          },
        } as any);
        mockEsClient.index.mockResolvedValueOnce({ _id: 'my-workflow-1' } as any);

        const resultB = await service.createWorkflow({ yaml: validYaml }, 'space-b', mockRequest);

        expect(resultA.id).toBe('my-workflow');
        expect(resultB.id).toBe('my-workflow-1');
        expect(resultA.id).not.toBe(resultB.id);

        // Both index() calls must use op_type:'create' so a concurrent writer
        // doesn't silently overwrite the other space's document.
        expect(mockEsClient.index).toHaveBeenCalledTimes(2);
        expect(mockEsClient.index).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({
            id: 'my-workflow',
            op_type: 'create',
            document: expect.objectContaining({ spaceId: 'space-a' }),
          })
        );
        expect(mockEsClient.index).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({
            id: 'my-workflow-1',
            op_type: 'create',
            document: expect.objectContaining({ spaceId: 'space-b' }),
          })
        );
      });

      it('rejects a user-supplied ID that is taken in another space (global uniqueness)', async () => {
        // The user picks "shared-id" in space-b, but it is already taken in space-a.
        mockEsClient.search.mockResolvedValue({
          hits: {
            hits: [{ _id: 'shared-id', _source: makeSource({ spaceId: 'space-a' }) }],
          },
        } as any);

        await expect(
          service.createWorkflow({ id: 'shared-id', yaml: validYaml }, 'space-b', mockRequest)
        ).rejects.toThrow(/already exists/);
        expect(mockEsClient.index).not.toHaveBeenCalled();

        // The ID-uniqueness check must NOT be space-scoped and must NOT
        // exclude tombstones. Query is a flat ids query.
        const searchArgs = mockEsClient.search.mock.calls[0][0] as any;
        expect(searchArgs.query).toEqual({ ids: { values: ['shared-id'] } });
      });

      it('rejects a user-supplied ID that matches a soft-deleted tombstone (any space)', async () => {
        // A workflow with this ID was soft-deleted earlier — the tombstone
        // still owns the `_id`, so reusing it would resurrect or collide
        // with that doc. The check must surface this case even though the
        // document carries a `deleted_at` timestamp and lives in a different space.
        mockEsClient.search.mockResolvedValue({
          hits: {
            hits: [
              {
                _id: 'recycled-id',
                _source: makeSource({
                  spaceId: 'space-other',
                  deleted_at: '2024-06-01T00:00:00.000Z',
                }),
              },
            ],
          },
        } as any);

        await expect(
          service.createWorkflow({ id: 'recycled-id', yaml: validYaml }, 'default', mockRequest)
        ).rejects.toThrow(/already exists/);
        expect(mockEsClient.index).not.toHaveBeenCalled();

        // The check must use a flat ids query — a `bool.must_not exists deleted_at`
        // clause would silently let the caller reuse a tombstoned ID.
        const searchArgs = mockEsClient.search.mock.calls[0][0] as any;
        expect(searchArgs.query).toEqual({ ids: { values: ['recycled-id'] } });
      });

      it('skips a server-generated base ID that matches a soft-deleted tombstone', async () => {
        // The natural base ID derived from the YAML name ("my-workflow") is
        // a tombstone in some other space. The resolver must walk past it
        // instead of handing it back as available.
        mockEsClient.search.mockResolvedValue({
          hits: {
            hits: [
              {
                _id: 'my-workflow',
                _source: makeSource({
                  spaceId: 'space-other',
                  deleted_at: '2024-06-01T00:00:00.000Z',
                }),
              },
            ],
          },
        } as any);
        mockEsClient.index.mockResolvedValue({ _id: 'my-workflow-1' } as any);

        const result = await service.createWorkflow({ yaml: validYaml }, 'default', mockRequest);

        expect(result.id).toBe('my-workflow-1');
        expect(mockEsClient.index).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'my-workflow-1', op_type: 'create' })
        );
      });

      it('retries a server-generated ID that loses a TOCTOU race (op_type:create returns 409)', async () => {
        // Precheck #1 (resolver): nothing exists, picks "my-workflow".
        mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } } as any);
        // Precheck #2 after the 409 (re-resolve): "my-workflow" is now taken.
        mockEsClient.search.mockResolvedValueOnce({
          hits: {
            hits: [{ _id: 'my-workflow', _source: makeSource() }],
          },
        } as any);

        const conflict = Object.assign(new Error('version conflict'), {
          statusCode: 409,
          meta: { statusCode: 409 },
        });
        mockEsClient.index
          .mockRejectedValueOnce(conflict) // first attempt loses the race
          .mockResolvedValueOnce({ _id: 'my-workflow-1' } as any); // retry succeeds

        const result = await service.createWorkflow({ yaml: validYaml }, 'default', mockRequest);

        expect(result.id).toBe('my-workflow-1');
        expect(mockEsClient.index).toHaveBeenCalledTimes(2);
        expect(mockEsClient.index).toHaveBeenNthCalledWith(
          1,
          expect.objectContaining({ id: 'my-workflow', op_type: 'create' })
        );
        expect(mockEsClient.index).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({ id: 'my-workflow-1', op_type: 'create' })
        );
      });

      it('does NOT retry a user-supplied ID that loses a TOCTOU race (caller picked the ID)', async () => {
        // Precheck says it is free at the moment of the call.
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
        const conflict = Object.assign(new Error('version conflict'), {
          statusCode: 409,
          meta: { statusCode: 409 },
        });
        mockEsClient.index.mockRejectedValueOnce(conflict);

        await expect(
          service.createWorkflow({ id: 'my-id', yaml: validYaml }, 'default', mockRequest)
        ).rejects.toThrow(/already exists/);
        // No retry: caller picked the ID and silently rewriting it would be wrong.
        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      });

      it('re-throws non-409 errors from index() without retrying', async () => {
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
        const serverErr = Object.assign(new Error('cluster_block_exception'), {
          statusCode: 503,
        });
        mockEsClient.index.mockRejectedValueOnce(serverErr);

        await expect(
          service.createWorkflow({ yaml: validYaml }, 'default', mockRequest)
        ).rejects.toThrow(/cluster_block_exception/);
        expect(mockEsClient.index).toHaveBeenCalledTimes(1);
      });

      it('gives up after the TOCTOU retry budget when every attempt loses the race', async () => {
        // Every precheck reports the index is free, but every write loses to a concurrent writer.
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
        const conflict = Object.assign(new Error('version conflict'), {
          statusCode: 409,
          meta: { statusCode: 409 },
        });
        mockEsClient.index.mockRejectedValue(conflict);

        await expect(
          service.createWorkflow({ yaml: validYaml }, 'default', mockRequest)
        ).rejects.toThrow(/Failed to allocate a unique workflow id/);
        // 1 initial attempt + bounded retries — must NOT be unbounded.
        expect(mockEsClient.index.mock.calls.length).toBeGreaterThan(1);
        expect(mockEsClient.index.mock.calls.length).toBeLessThan(20);
      });
    });
  });

  describe('bulkCreateWorkflows', () => {
    const mockRequest = {
      auth: {
        credentials: {
          username: 'test-user',
        },
      },
    } as any;

    it('should bulk create workflows successfully', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          { create: { _id: 'workflow-1', status: 201 } },
          { create: { _id: 'workflow-2', status: 201 } },
        ],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
        {
          yaml: `
name: workflow two
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "World"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(2);
      expect(result.failed).toHaveLength(0);
      expect(result.created[0].name).toBe('workflow one');
      expect(result.created[1].name).toBe('workflow two');
      expect(mockEsClient.bulk).toHaveBeenCalledWith(
        expect.objectContaining({
          refresh: 'wait_for',
          require_alias: true,
        })
      );
    });

    it('should handle partial failures in bulk create', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          { create: { _id: 'workflow-1', status: 201 } },
          {
            create: {
              _id: 'workflow-2',
              status: 400,
              error: { type: 'mapper_parsing_exception', reason: 'failed to parse' },
            },
          },
        ],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: good workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
        {
          yaml: `
name: bad workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "World"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(1);
      expect(result.created[0].name).toBe('good workflow');
      expect(result.failed[0].index).toBe(1);
      expect(result.failed[0].error).toContain('failed to parse');
    });

    it('should handle invalid yaml in bulk create without failing entire batch', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: valid workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
    });

    it('should return empty results when given empty array', async () => {
      const result = await service.bulkCreateWorkflows([], 'default', mockRequest);

      expect(result.created).toHaveLength(0);
      expect(result.failed).toHaveLength(0);
      expect(mockEsClient.bulk).not.toHaveBeenCalled();
    });

    it('should reject malformed custom IDs and include them in failed', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: valid workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
        {
          yaml: `
name: bad id workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "World"
`,
          id: 'NOT_A_VALID.ID',
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.created[0].name).toBe('valid workflow');
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].index).toBe(1);
      expect(result.failed[0].error).toContain('Invalid workflow ID format');
    });

    it('should schedule triggers for created workflows with scheduled triggers', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: scheduled workflow
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(mockTaskScheduler.scheduleWorkflowTask).toHaveBeenCalledWith(
        expect.any(String),
        'default',
        expect.objectContaining({ type: 'scheduled' }),
        mockRequest,
        computeDefinitionBinding({ yaml: workflows[0].yaml })
      );
    });

    it('does not schedule triggers when workflow is disabled', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: disabled scheduled workflow
enabled: false
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('should log warning when trigger scheduling fails without affecting result', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn().mockRejectedValue(new Error('scheduling failed')),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: scheduled workflow
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      // Workflow should still be in created despite scheduling failure
      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to schedule trigger')
      );
    });

    it('should unschedule existing tasks when an overwrite removes the scheduled trigger', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn(),
        updateWorkflowTasks: jest.fn(),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'my-custom-id',
          yaml: `
name: manual workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      await service.bulkCreateWorkflows(workflows, 'default', mockRequest, { overwrite: true });

      expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('my-custom-id');
      expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('should unschedule existing tasks when an overwrite disables a scheduled workflow', async () => {
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn(),
        updateWorkflowTasks: jest.fn(),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'my-custom-id',
          yaml: `
name: disabled scheduled workflow
enabled: false
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      await service.bulkCreateWorkflows(workflows, 'default', mockRequest, { overwrite: true });

      expect(mockTaskScheduler.unscheduleWorkflowTasks).toHaveBeenCalledWith('my-custom-id');
      expect(mockTaskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('should update scheduled tasks with the caller request when an overwrite keeps the scheduled trigger', async () => {
      const overwriteScheduledYaml = `
name: scheduled workflow
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn(),
        updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        unscheduleWorkflowTasks: jest.fn(),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);
      // The scheduler sync re-reads the saved workflow before updating its tasks
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'my-custom-id',
              _source: {
                ...mockWorkflowDocument._source,
                name: 'scheduled workflow',
                yaml: overwriteScheduledYaml,
                triggerTypes: ['scheduled'],
                definition: {
                  name: 'scheduled workflow',
                  enabled: true,
                  triggers: [{ type: 'scheduled', with: { every: '5m' } }],
                  steps: [],
                },
              },
            },
          ],
        },
      } as any);

      const workflows = [{ id: 'my-custom-id', yaml: overwriteScheduledYaml }];

      await service.bulkCreateWorkflows(workflows, 'default', mockRequest, { overwrite: true });

      expect(mockTaskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'my-custom-id' }),
        'default',
        mockRequest
      );
      expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      expect(mockTaskScheduler.scheduleWorkflowTask).not.toHaveBeenCalled();
    });

    it('logs a failed scheduler sync after an overwrite instead of dropping it', async () => {
      const yaml = `
name: scheduled workflow
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;
      const mockTaskScheduler = {
        scheduleWorkflowTask: jest.fn(),
        updateWorkflowTasks: jest.fn().mockRejectedValue(new Error('task manager down')),
        unscheduleWorkflowTasks: jest.fn(),
      };
      service.setTaskScheduler(mockTaskScheduler as any);
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'my-custom-id',
              _source: {
                ...mockWorkflowDocument._source,
                yaml,
                triggerTypes: ['scheduled'],
                definition: {
                  name: 'scheduled workflow',
                  enabled: true,
                  triggers: [{ type: 'scheduled', with: { every: '5m' } }],
                  steps: [],
                },
              },
            },
          ],
        },
      } as any);

      await service.bulkCreateWorkflows([{ id: 'my-custom-id', yaml }], 'default', mockRequest, {
        overwrite: true,
      });

      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Failed to sync the schedule of workflow my-custom-id')
      );
      expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('task manager down'));
    });

    it('should warn without failing the overwrite when the task scheduler is unavailable', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'my-custom-id',
          yaml: `
name: scheduled workflow
triggers:
  - type: 'scheduled'
    with:
      every: '5m'
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest, {
        overwrite: true,
      });

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Skipping scheduler sync for workflow my-custom-id in space default: task scheduler is unavailable'
      );
    });

    it('should use index operation when overwrite is true', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'workflow-1', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest, {
        overwrite: true,
      });

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);

      const bulkCall = mockEsClient.bulk.mock.calls[0][0];
      const firstOp = bulkCall.operations?.[0];
      expect(firstOp).toHaveProperty('index');
      expect(firstOp).not.toHaveProperty('create');
    });

    it('should use create operation by default (no overwrite)', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);

      const bulkCall = mockEsClient.bulk.mock.calls[0][0];
      const firstOp = bulkCall.operations?.[0];
      expect(firstOp).toHaveProperty('create');
      expect(firstOp).not.toHaveProperty('index');
    });

    it('should fail user-supplied IDs that already exist when overwrite is false', async () => {
      // Mock checkExistingIds search to return 'my-custom-id' as existing
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'my-custom-id',
              _source: { name: 'Existing', spaceId: 'default', yaml: '', valid: true },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      const workflows = [
        {
          id: 'my-custom-id',
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(0);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('my-custom-id');
      expect(result.failed[0].error).toContain('already exists');
      expect(mockEsClient.bulk).not.toHaveBeenCalled();
    });

    it('should allow user-supplied IDs that already exist when overwrite is true', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'my-custom-id', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'my-custom-id',
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest, {
        overwrite: true,
      });

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);
      // Should NOT have called search for conflict check when overwrite is true
      // (only the resolveUniqueWorkflowIds search is expected for server-gen IDs,
      // but this workflow has a custom ID so no server-gen resolution needed)
    });

    it('should resolve server-generated ID collisions against database', async () => {
      // Mock resolveUniqueWorkflowIds search to return 'workflow-one' as existing
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'workflow-one',
              _source: { name: 'Existing', spaceId: 'default', yaml: '', valid: true },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'workflow-one-1', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: Workflow One
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(0);

      const bulkCall = mockEsClient.bulk.mock.calls[0][0] as {
        operations: Array<{ create: { _id: string } }>;
      };
      const id = bulkCall.operations
        .filter((op): op is { create: { _id: string } } => 'create' in op)
        .map((op) => op.create._id);

      // Should have resolved to workflow-one-1 since workflow-one already exists
      expect(id[0]).toBe('workflow-one-1');
    });

    it('should resolve server-generated IDs against both database and in-batch', async () => {
      // Mock: 'duplicate-name' already exists in the database
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'duplicate-name',
              _source: { name: 'Existing', spaceId: 'default', yaml: '', valid: true },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          { create: { _id: 'duplicate-name-1', status: 201 } },
          { create: { _id: 'duplicate-name-2', status: 201 } },
        ],
        took: 10,
      } as any);

      const yaml = `
name: Duplicate Name
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

      const result = await service.bulkCreateWorkflows(
        [{ yaml }, { yaml }],
        'default',
        mockRequest
      );

      const bulkCall = mockEsClient.bulk.mock.calls[0][0] as {
        operations: Array<{ create: { _id: string } }>;
      };
      const ids = bulkCall.operations
        .filter((op): op is { create: { _id: string } } => 'create' in op)
        .map((op) => op.create._id);

      // 'duplicate-name' taken in DB, so first gets -1, second gets -2
      expect(ids[0]).toBe('duplicate-name-1');
      expect(ids[1]).toBe('duplicate-name-2');

      expect(result.created).toHaveLength(2);
    });

    it('should fail duplicate user-supplied IDs within the same batch', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'same-id', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'same-id',
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
        {
          id: 'same-id',
          yaml: `
name: workflow two
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "World"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].error).toContain('Duplicate workflow id');
    });

    it('should keep the first workflow when user-supplied IDs are duplicated in a batch', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'same-id', status: 201 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'same-id',
          yaml: `
name: first workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "I am first"
`,
        },
        {
          id: 'same-id',
          yaml: `
name: second workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "I am second"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.created[0].name).toBe('first workflow');
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].index).toBe(1);
      expect(result.failed[0].error).toContain('Duplicate workflow id');
    });

    it('should route server-generated IDs around user-supplied IDs in the same batch', async () => {
      // resolveUniqueWorkflowIds: no candidates exist in DB
      mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          { create: { _id: 'my-workflow', status: 201 } },
          { create: { _id: 'my-workflow-1', status: 201 } },
        ],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'my-workflow',
          yaml: `
name: custom id workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Custom"
`,
        },
        {
          yaml: `
name: My Workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "Server gen"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(2);

      const bulkCall = mockEsClient.bulk.mock.calls[0][0] as {
        operations: Array<{ create: { _id: string } }>;
      };
      const ids = bulkCall.operations
        .filter((op): op is { create: { _id: string } } => 'create' in op)
        .map((op) => op.create._id);

      expect(ids[0]).toBe('my-workflow');
      expect(ids[1]).toBe('my-workflow-1');
    });

    it('should fail duplicate user-supplied IDs even when overwrite is true', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'same-id', status: 200 } }],
        took: 10,
      } as any);

      const workflows = [
        {
          id: 'same-id',
          yaml: `
name: first
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "a"
`,
        },
        {
          id: 'same-id',
          yaml: `
name: second
triggers:
  - type: manual
steps:
  - type: console
    name: step-two
    with:
      message: "b"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest, {
        overwrite: true,
      });

      expect(result.created).toHaveLength(1);
      expect(result.created[0].name).toBe('first');
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].index).toBe(1);
      expect(result.failed[0].error).toContain('Duplicate workflow id');
    });

    it('should keep only the first of three user-supplied duplicates', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ create: { _id: 'triple', status: 201 } }],
        took: 10,
      } as any);

      const yaml = `
name: triple workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

      const workflows = [
        { id: 'triple', yaml },
        { id: 'triple', yaml },
        { id: 'triple', yaml },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(1);
      expect(result.failed).toHaveLength(2);
      expect(result.failed[0].index).toBe(1);
      expect(result.failed[1].index).toBe(2);
      expect(result.failed[0].error).toContain('Duplicate workflow id');
      expect(result.failed[1].error).toContain('Duplicate workflow id');
    });

    it('should handle create operation version_conflict_engine_exception gracefully', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            create: {
              _id: 'workflow-one',
              status: 409,
              error: {
                type: 'version_conflict_engine_exception',
                reason: 'document already exists',
              },
            },
          },
        ],
        took: 10,
      } as any);

      const workflows = [
        {
          yaml: `
name: workflow one
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(0);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].error).toContain('document already exists');
    });

    it('should block user-supplied ID that matches a soft-deleted workflow', async () => {
      // checkExistingIds intentionally includes soft-deleted workflows
      // (no deleted_at filter) so their IDs cannot be reassigned.
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'soft-deleted-id',
              _source: {
                name: 'Deleted',
                spaceId: 'default',
                yaml: '',
                valid: true,
                deleted_at: '2024-01-01T00:00:00.000Z',
              },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      const workflows = [
        {
          id: 'soft-deleted-id',
          yaml: `
name: reuse attempt
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`,
        },
      ];

      const result = await service.bulkCreateWorkflows(workflows, 'default', mockRequest);

      expect(result.created).toHaveLength(0);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0].id).toBe('soft-deleted-id');
      expect(result.failed[0].error).toContain('already exists');
    });

    // --- Global uniqueness + TOCTOU regression coverage ---------------------
    describe('global uniqueness + TOCTOU', () => {
      const validYaml = (name: string) => `
name: ${name}
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

      const makeSource = (overrides: Record<string, unknown> = {}) => ({
        name: 'Existing',
        enabled: true,
        spaceId: 'default',
        yaml: 'name: Existing',
        valid: true,
        created_at: '2023-01-01T00:00:00.000Z',
        updated_at: '2023-01-01T00:00:00.000Z',
        createdBy: 'test-user',
        lastUpdatedBy: 'test-user',
        deleted_at: null,
        ...overrides,
      });

      it('rejects bulk user-supplied IDs that are taken in another space (global uniqueness)', async () => {
        // resolveAndDeduplicateBulkIds queries existing IDs across the whole index;
        // a hit in another space must still surface as a conflict.
        mockEsClient.search.mockResolvedValue({
          hits: {
            hits: [{ _id: 'taken', _source: makeSource({ spaceId: 'space-other' }) }],
          },
        } as any);

        const result = await service.bulkCreateWorkflows(
          [{ id: 'taken', yaml: validYaml('A') }],
          'space-current',
          mockRequest
        );

        expect(result.created).toEqual([]);
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0].id).toBe('taken');
        expect(mockEsClient.bulk).not.toHaveBeenCalled();

        // The lookup must NOT include a spaceId filter — flat ids query.
        const searchArgs = mockEsClient.search.mock.calls[0][0] as any;
        expect(searchArgs.query).toEqual({ ids: { values: ['taken'] } });
      });

      it('rejects a bulk user-supplied ID that matches a soft-deleted tombstone', async () => {
        // The collision lookup must include tombstones — bulk reuse of a
        // soft-deleted ID is just as wrong as direct create reuse.
        mockEsClient.search.mockResolvedValue({
          hits: {
            hits: [
              {
                _id: 'recycled-id',
                _source: makeSource({
                  spaceId: 'space-other',
                  deleted_at: '2024-06-01T00:00:00.000Z',
                }),
              },
            ],
          },
        } as any);

        const result = await service.bulkCreateWorkflows(
          [{ id: 'recycled-id', yaml: validYaml('A') }],
          'default',
          mockRequest
        );

        expect(result.created).toEqual([]);
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0].id).toBe('recycled-id');
        expect(mockEsClient.bulk).not.toHaveBeenCalled();
      });

      it('queries the ID index globally without a spaceId filter for server-generated IDs', async () => {
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
        mockEsClient.bulk.mockResolvedValue({
          errors: false,
          items: [{ create: { _id: 'a', status: 201 } }],
        } as any);

        await service.bulkCreateWorkflows([{ yaml: validYaml('A') }], 'space-x', mockRequest);

        // The collision query must be a flat ids query — no `bool.must` term on spaceId.
        const searchArgs = mockEsClient.search.mock.calls[0][0] as any;
        expect(searchArgs.query).toMatchObject({ ids: { values: expect.any(Array) } });
        expect(searchArgs.query.bool).toBeUndefined();
      });

      it('retries server-generated bulk entries that hit a 409 in the bulk response', async () => {
        // First lookup: nothing is taken — resolver picks "my-workflow".
        mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [] } } as any);
        // First bulk: the only entry loses the race with status 409.
        mockEsClient.bulk.mockResolvedValueOnce({
          errors: true,
          items: [
            {
              create: {
                _id: 'my-workflow',
                status: 409,
                error: { type: 'version_conflict_engine_exception', reason: 'exists' },
              },
            },
          ],
        } as any);
        // Re-resolve lookup: "my-workflow" is now taken in the index.
        mockEsClient.search.mockResolvedValueOnce({
          hits: { hits: [{ _id: 'my-workflow', _source: makeSource() }] },
        } as any);
        // Second bulk: succeeds with the next candidate "my-workflow-1".
        mockEsClient.bulk.mockResolvedValueOnce({
          errors: false,
          items: [{ create: { _id: 'my-workflow-1', status: 201 } }],
        } as any);

        const result = await service.bulkCreateWorkflows(
          [{ yaml: validYaml('My Workflow') }],
          'default',
          mockRequest
        );

        expect(result.created).toHaveLength(1);
        expect(result.created[0].id).toBe('my-workflow-1');
        expect(result.failed).toHaveLength(0);
        expect(mockEsClient.bulk).toHaveBeenCalledTimes(2);
      });

      it('does NOT retry user-supplied bulk entries that hit a 409 in the bulk response', async () => {
        mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
        mockEsClient.bulk.mockResolvedValueOnce({
          errors: true,
          items: [
            {
              create: {
                _id: 'fixed',
                status: 409,
                error: { type: 'version_conflict_engine_exception', reason: 'exists' },
              },
            },
          ],
        } as any);

        const result = await service.bulkCreateWorkflows(
          [{ id: 'fixed', yaml: validYaml('A') }],
          'default',
          mockRequest
        );

        expect(result.created).toEqual([]);
        expect(result.failed).toHaveLength(1);
        expect(result.failed[0].id).toBe('fixed');
        // User-supplied IDs are surfaced directly — no retry, no second bulk call.
        expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('updateWorkflow', () => {
    it('should update workflow successfully', async () => {
      const mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      } as any;

      const command = {
        yaml: 'name: Updated Workflow\nenabled: true\ntriggers:\n  - type: manual\nsteps:\n  - type: console\n    name: first-step\n    with:\n      message: "Hello, world!"',
      };

      mockEsClient.search.mockResolvedValue({ hits: { hits: [mockWorkflowDocument] } } as any);

      const result = await service.updateWorkflow(
        'test-workflow-id',
        command,
        'default',
        mockRequest
      );

      expect(result.id).toBe('test-workflow-id');
      expect(result.validationErrors).toEqual([]);
      expect(result.enabled).toBe(true);
      expect(result.valid).toBe(true);

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'test-workflow-id',
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'Updated Workflow',
            enabled: true,
            valid: true,
            yaml: command.yaml,
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('refreshes scheduled task credentials when editing an enabled scheduled workflow', async () => {
      const request = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;
      const taskScheduler = {
        updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
      };
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      };
      const existingDoc = {
        _id: 'test-workflow-id',
        _source: {
          ...mockWorkflowDocument._source,
          enabled: true,
          valid: true,
          triggerTypes: ['scheduled'],
          definition: scheduledDefinition,
          yaml: [
            'name: Test Workflow',
            'enabled: true',
            'triggers:',
            '  - type: scheduled',
            '    with:',
            '      every: 30s',
            'steps: []',
          ].join('\n'),
        },
      };
      const updatedDoc = {
        ...existingDoc,
        _source: {
          ...existingDoc._source,
          tags: ['new'],
          lastUpdatedBy: 'test-user',
        },
      };

      service.setTaskScheduler(taskScheduler as any);
      mockEsClient.search
        .mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any)
        .mockImplementationOnce(readBackAfterWrite(updatedDoc));

      await service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request);

      expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'test-workflow-id',
          definition: scheduledDefinition,
        }),
        'default',
        request
      );
      expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    });

    describe('when the saved yaml may be superseded', () => {
      const request = { auth: { credentials: { username: 'test-user' } } } as any;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      };
      const existingDoc = {
        _id: 'test-workflow-id',
        _source: {
          ...mockWorkflowDocument._source,
          enabled: true,
          valid: true,
          triggerTypes: ['scheduled'],
          definition: scheduledDefinition,
          yaml: [
            'name: Test Workflow',
            'enabled: true',
            'triggers:',
            '  - type: scheduled',
            '    with:',
            '      every: 30s',
            'steps: []',
          ].join('\n'),
        },
      };
      const newerSave = {
        ...existingDoc,
        _source: { ...existingDoc._source, yaml: `${existingDoc._source.yaml}\n# a newer save` },
      };
      const makeScheduler = () => ({
        updateWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
      });

      it('leaves the schedule to a newer save when the stored yaml is no longer the saved one', async () => {
        const taskScheduler = makeScheduler();
        service.setTaskScheduler(taskScheduler as any);
        mockEsClient.search
          .mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any)
          .mockResolvedValueOnce({ hits: { hits: [newerSave] } } as any);

        await service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request);

        expect(taskScheduler.updateWorkflowTasks).not.toHaveBeenCalled();
        expect(taskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
      });

      it('replaces the task of a concurrent save when this save is still the latest', async () => {
        const taskScheduler = makeScheduler();
        taskScheduler.updateWorkflowTasks.mockRejectedValueOnce(
          new ConcurrentScheduleUpdateError('test-workflow-id')
        );
        service.setTaskScheduler(taskScheduler as any);
        mockEsClient.search
          .mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any)
          .mockImplementationOnce(readBackAfterWrite(existingDoc))
          .mockImplementationOnce(readBackAfterWrite(existingDoc));

        await service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request);

        expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(2);
      });

      it('leaves the schedule to a concurrent save that has been superseded since', async () => {
        const taskScheduler = makeScheduler();
        taskScheduler.updateWorkflowTasks.mockRejectedValueOnce(
          new ConcurrentScheduleUpdateError('test-workflow-id')
        );
        service.setTaskScheduler(taskScheduler as any);
        mockEsClient.search
          .mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any)
          .mockImplementationOnce(readBackAfterWrite(existingDoc))
          .mockResolvedValueOnce({ hits: { hits: [newerSave] } } as any);

        await service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request);

        expect(taskScheduler.updateWorkflowTasks).toHaveBeenCalledTimes(1);
      });

      it('rethrows a scheduler failure that is not a concurrent save', async () => {
        const taskScheduler = makeScheduler();
        taskScheduler.updateWorkflowTasks.mockRejectedValueOnce(new Error('task manager down'));
        service.setTaskScheduler(taskScheduler as any);
        mockEsClient.search
          .mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any)
          .mockImplementationOnce(readBackAfterWrite(existingDoc));

        await expect(
          service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request)
        ).rejects.toThrow('task manager down');
      });
    });

    it('warns when an enabled scheduled workflow needs scheduler sync but the scheduler is unavailable', async () => {
      const request = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;
      const scheduledDefinition = {
        name: 'Test Workflow',
        enabled: true,
        triggers: [{ type: 'scheduled', with: { every: '30s' } }],
        steps: [],
      };
      const existingDoc = {
        _id: 'test-workflow-id',
        _source: {
          ...mockWorkflowDocument._source,
          enabled: true,
          valid: true,
          triggerTypes: ['scheduled'],
          definition: scheduledDefinition,
          yaml: [
            'name: Test Workflow',
            'enabled: true',
            'triggers:',
            '  - type: scheduled',
            '    with:',
            '      every: 30s',
            'steps: []',
          ].join('\n'),
        },
      };

      mockEsClient.search.mockResolvedValueOnce({ hits: { hits: [existingDoc] } } as any);

      await service.updateWorkflow('test-workflow-id', { tags: ['new'] }, 'default', request);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Skipping scheduler sync for workflow test-workflow-id in space default: task scheduler is unavailable'
      );
    });

    it('should throw error when workflow not found', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);

      const command = {
        yaml: 'name: Updated Workflow\nenabled: true\ntriggers: []',
      };

      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      await expect(
        service.updateWorkflow('non-existent-id', command, 'default', mockRequest)
      ).rejects.toThrow('Workflow with id non-existent-id not found in space default');
    });

    it('should save yaml not conforming to the schema, but set "enabled" and "valid" to false', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const command = {
        yaml: 'name: Updated Workflow\nenabled: true\ntriggers:\n  - type: invalid-trigger-type',
      };

      mockEsClient.search.mockResolvedValue({ hits: { hits: [mockWorkflowDocument] } } as any);

      const result = await service.updateWorkflow(
        'test-workflow-id',
        command,
        'default',
        mockRequest
      );

      expect(result.id).toBe('test-workflow-id');
      expect(result.enabled).toBe(false);
      expect(result.valid).toBe(false);
      expect(result.validationErrors).toEqual(
        expect.arrayContaining([
          expect.stringContaining('Invalid trigger type. Available: manual, alert, scheduled'),
          expect.stringContaining('No steps found. Add at least one step.'),
        ])
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'test-workflow-id',
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'Test Workflow',
            enabled: false,
            valid: false,
            yaml: 'name: Updated Workflow\nenabled: true\ntriggers:\n  - type: invalid-trigger-type',
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
            definition: undefined,
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('should save incomplete yaml, but set "enabled" and "valid" to false', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const command = {
        yaml: 'name: Updated Workflow',
      };

      mockEsClient.search.mockResolvedValue({ hits: { hits: [mockWorkflowDocument] } } as any);

      const result = await service.updateWorkflow(
        'test-workflow-id',
        command,
        'default',
        mockRequest
      );

      expect(result.id).toBe('test-workflow-id');
      expect(result.enabled).toBe(false);
      expect(result.valid).toBe(false);
      expect(result.validationErrors).toEqual(
        expect.arrayContaining([
          expect.stringContaining('No triggers found. Add at least one trigger.'),
          expect.stringContaining('No steps found. Add at least one step.'),
        ])
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'test-workflow-id',
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'Test Workflow',
            enabled: false,
            valid: false,
            yaml: command.yaml,
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
            definition: undefined,
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('should save invalid yaml, but do not update definition fields and update enabled, valid to false', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const command = {
        yaml: '  name: Test Workflow\nenabled: true\n  triggers:\n  - type: alert',
      };

      mockEsClient.search.mockResolvedValue({ hits: { hits: [mockWorkflowDocument] } } as any);

      const result = await service.updateWorkflow(
        'test-workflow-id',
        command,
        'default',
        mockRequest
      );

      expect(result.id).toBe('test-workflow-id');
      expect(result.enabled).toBe(false);
      expect(result.valid).toBe(false);
      expect(result.validationErrors[0]).toEqual(
        expect.stringContaining('Unexpected scalar at node end at line 2')
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'test-workflow-id',
          index: '.workflows-workflows',
          document: expect.objectContaining({
            name: 'Test Workflow',
            enabled: false,
            valid: false,
            yaml: command.yaml,
            lastUpdatedBy: 'test-user',
            spaceId: 'default',
            definition: undefined,
          }),
          refresh: true,
          require_alias: true,
        })
      );
    });

    it('should preserve YAML comments, formatting, and template expressions when toggling enabled', async () => {
      const mockRequest = {
        auth: {
          credentials: { username: 'test-user' },
        },
      } as any;

      const yamlWithComments = `# Workflow configuration
name: Test Workflow
description: A test workflow

# Whether the workflow is active
enabled: false

triggers:
  - type: manual

steps:
  # Create a Jira ticket
  - type: console
    name: first-step
    with:
      message: "{{ inputs.comment }}"`;

      const existingDoc = {
        _id: 'test-workflow-id',
        _source: {
          ...mockWorkflowDocument._source,
          enabled: false,
          yaml: yamlWithComments,
          definition: {
            name: 'Test Workflow',
            enabled: false,
            triggers: [{ type: 'manual' }],
            steps: [
              {
                type: 'console',
                name: 'first-step',
                with: { message: '{{ inputs.comment }}' },
              },
            ],
          },
        },
      };

      mockEsClient.search.mockResolvedValue({ hits: { hits: [existingDoc] } } as any);

      // Toggle enabled without providing yaml (metadata-only update)
      await service.updateWorkflow('test-workflow-id', { enabled: true }, 'default', mockRequest);

      const indexCall = mockEsClient.index.mock.calls[0][0] as any;
      const savedYaml = indexCall.document.yaml;

      // enabled should be toggled
      expect(savedYaml).toContain('enabled: true');
      expect(savedYaml).not.toContain('enabled: false');

      // Comments should be preserved
      expect(savedYaml).toContain('# Workflow configuration');
      expect(savedYaml).toContain('# Whether the workflow is active');
      expect(savedYaml).toContain('# Create a Jira ticket');

      // Template expressions should not be corrupted
      expect(savedYaml).toContain('{{ inputs.comment }}');
      expect(savedYaml).not.toContain('null');

      // Blank lines should be preserved
      expect((savedYaml.match(/\n\n/g) || []).length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('deleteWorkflows', () => {
    it('should soft delete workflows', async () => {
      // Mock search to return the workflow to delete
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [mockWorkflowDocument],
          total: { value: 1 },
        },
      } as any);
      mockEsClient.bulk.mockResolvedValue({
        items: [
          {
            index: {
              _id: 'test-workflow-id',
              status: 200,
            },
          },
        ],
      } as any);

      const result = await service.deleteWorkflows(['test-workflow-id'], 'default');

      expect(result).toEqual({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['test-workflow-id'],
      });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              must: [{ ids: { values: ['test-workflow-id'] } }, { term: { spaceId: 'default' } }],
            },
          },
          size: 1,
        })
      );
      // Verify bulk was called with correct structure
      const bulkCall = mockEsClient.bulk.mock.calls[0][0];
      expect(bulkCall.index).toBe('.workflows-workflows');
      expect(bulkCall.operations).toBeDefined();
      expect(bulkCall.operations).toHaveLength(2); // metadata + document
      expect(bulkCall.operations![0]).toEqual({ index: { _id: 'test-workflow-id' } });
      expect(bulkCall.operations![1]).toMatchObject({
        enabled: false,
        deleted_at: expect.any(Date),
      });
    });

    it('should handle not found workflows gracefully', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [],
          total: { value: 0 },
        },
      } as any);

      const result = await service.deleteWorkflows(['non-existent-id'], 'default');

      expect(result).toEqual({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: [],
      });
    });

    it('should handle partial failures when deleting multiple workflows', async () => {
      const mockWorkflowDocument2 = {
        _id: 'workflow-2',
        _source: {
          ...mockWorkflowDocument._source,
          name: 'Test Workflow 2',
        },
      };

      // Mock search to return both workflows
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [{ ...mockWorkflowDocument, _id: 'workflow-1' }, mockWorkflowDocument2],
          total: { value: 2 },
        },
      } as any);

      // Mock bulk operation where one succeeds and one fails
      mockEsClient.bulk.mockResolvedValue({
        items: [
          {
            index: {
              _id: 'workflow-1',
              status: 200,
            },
          },
          {
            index: {
              _id: 'workflow-2',
              status: 500,
              error: {
                reason: 'Database error',
              },
            },
          },
        ],
      } as any);

      const result = await service.deleteWorkflows(['workflow-1', 'workflow-2'], 'default');

      expect(result).toEqual({
        total: 2,
        deleted: 1,
        failures: [{ id: 'workflow-2', error: 'Database error' }],
        successfulIds: ['workflow-1'],
      });
    });

    const noRunningExecutions = () => ({ hits: { hits: [], total: { value: 0 } } } as any);

    const mockHardDeleteSearchSequence = (
      workflowDoc: typeof mockWorkflowDocument = mockWorkflowDocument
    ) => {
      mockEsClient.search
        .mockResolvedValueOnce({
          hits: { hits: [workflowDoc], total: { value: 1 } },
        } as any)
        .mockResolvedValueOnce(noRunningExecutions())
        // Storage adapter's delete() performs an internal search before calling esClient.delete
        .mockResolvedValueOnce({
          hits: { hits: [workflowDoc], total: { value: 1 } },
        } as any);
      // Mock the bulk disable step (disable-first to close TOCTOU race window)
      mockEsClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ index: { _id: workflowDoc._id, status: 200 } }],
      } as any);
    };

    it('should hard delete workflows when force=true', async () => {
      mockHardDeleteSearchSequence();
      mockEsClient.delete.mockResolvedValue({
        _id: 'test-workflow-id',
        result: 'deleted',
      } as any);

      const result = await service.deleteWorkflows(['test-workflow-id'], 'default', {
        force: true,
      });

      expect(result).toEqual({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['test-workflow-id'],
      });

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: {
            bool: {
              must: [{ ids: { values: ['test-workflow-id'] } }, { term: { spaceId: 'default' } }],
            },
          },
        })
      );
      expect(mockEsClient.delete).toHaveBeenCalled();
      // bulk is called once for the disable-first step (not for the delete itself)
      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
    });

    it('should reject hard delete when workflows have running executions', async () => {
      mockEsClient.search
        .mockResolvedValueOnce({
          hits: { hits: [mockWorkflowDocument], total: { value: 1 } },
        } as any)
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'exec-1',
                _source: {
                  spaceId: 'default',
                  status: 'running',
                  workflowId: 'test-workflow-id',
                  triggeredBy: 'manual',
                },
              },
            ],
            total: { value: 1 },
          },
        } as any);
      // Mock bulk for disable + restore (rollback)
      mockEsClient.bulk
        .mockResolvedValueOnce({
          errors: false,
          items: [{ index: { _id: 'test-workflow-id', status: 200 } }],
        } as any)
        .mockResolvedValueOnce({
          errors: false,
          items: [{ index: { _id: 'test-workflow-id', status: 200 } }],
        } as any);

      await expect(
        service.deleteWorkflows(['test-workflow-id'], 'default', { force: true })
      ).rejects.toThrow('Cannot force-delete workflows with running executions');

      expect(mockEsClient.delete).not.toHaveBeenCalled();
      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
      // Verify workflows were disabled then re-enabled (rollback)
      expect(mockEsClient.bulk).toHaveBeenCalledTimes(2);
    });

    it('should purge executions and step executions scoped to spaceId on hard delete', async () => {
      mockHardDeleteSearchSequence();
      mockEsClient.delete.mockResolvedValue({
        _id: 'test-workflow-id',
        result: 'deleted',
      } as any);

      await service.deleteWorkflows(['test-workflow-id'], 'default', { force: true });

      const expectedQuery = {
        bool: {
          must: [{ terms: { workflowId: ['test-workflow-id'] } }, { term: { spaceId: 'default' } }],
        },
      };

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledTimes(2);
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: WORKFLOWS_EXECUTIONS_INDEX,
          query: expectedQuery,
        })
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: WORKFLOWS_STEP_EXECUTIONS_INDEX,
          query: expectedQuery,
        })
      );
    });

    it('should only purge data in the specified space when force deleting', async () => {
      const workflowInSpaceA = {
        _id: 'workflow-shared-id',
        _source: { ...mockWorkflowDocument._source, spaceId: 'space-a' },
      };
      mockHardDeleteSearchSequence(workflowInSpaceA as typeof mockWorkflowDocument);
      mockEsClient.delete.mockResolvedValue({
        _id: 'workflow-shared-id',
        result: 'deleted',
      } as any);

      await service.deleteWorkflows(['workflow-shared-id'], 'space-a', { force: true });

      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: WORKFLOWS_EXECUTIONS_INDEX,
          query: {
            bool: {
              must: [
                { terms: { workflowId: ['workflow-shared-id'] } },
                { term: { spaceId: 'space-a' } },
              ],
            },
          },
        })
      );
      expect(mockEsClient.deleteByQuery).toHaveBeenCalledWith(
        expect.objectContaining({
          index: WORKFLOWS_STEP_EXECUTIONS_INDEX,
          query: {
            bool: {
              must: [
                { terms: { workflowId: ['workflow-shared-id'] } },
                { term: { spaceId: 'space-a' } },
              ],
            },
          },
        })
      );
    });

    it('should not purge related data on soft delete', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [mockWorkflowDocument],
          total: { value: 1 },
        },
      } as any);
      mockEsClient.bulk.mockResolvedValue({
        items: [{ index: { _id: 'test-workflow-id', status: 200 } }],
      } as any);

      await service.deleteWorkflows(['test-workflow-id'], 'default');

      expect(mockEsClient.deleteByQuery).not.toHaveBeenCalled();
    });

    it('should handle failures during hard delete', async () => {
      mockEsClient.search
        .mockResolvedValueOnce({
          hits: {
            hits: [
              { ...mockWorkflowDocument, _id: 'wf-1' },
              { ...mockWorkflowDocument, _id: 'wf-2' },
            ],
            total: { value: 2 },
          },
        } as any)
        .mockResolvedValueOnce(noRunningExecutions())
        .mockResolvedValueOnce(noRunningExecutions())
        // Storage adapter's delete() internal search per workflow
        .mockResolvedValueOnce({
          hits: { hits: [{ ...mockWorkflowDocument, _id: 'wf-1' }], total: { value: 1 } },
        } as any)
        .mockResolvedValueOnce({
          hits: { hits: [{ ...mockWorkflowDocument, _id: 'wf-2' }], total: { value: 1 } },
        } as any);
      // Mock bulk disable for two enabled workflows
      mockEsClient.bulk.mockResolvedValueOnce({
        errors: false,
        items: [{ index: { _id: 'wf-1', status: 200 } }, { index: { _id: 'wf-2', status: 200 } }],
      } as any);
      mockEsClient.delete
        .mockResolvedValueOnce({ _id: 'wf-1', result: 'deleted' } as any)
        .mockRejectedValueOnce(new Error('ES delete failed'));

      const result = await service.deleteWorkflows(['wf-1', 'wf-2'], 'default', { force: true });

      expect(result).toEqual({
        total: 2,
        deleted: 1,
        failures: [{ id: 'wf-2', error: 'ES delete failed' }],
        successfulIds: ['wf-1'],
      });
    });

    it('should use individual deletes (not bulk) for removing workflow documents on force=true', async () => {
      mockHardDeleteSearchSequence();
      mockEsClient.delete.mockResolvedValue({
        _id: 'test-workflow-id',
        result: 'deleted',
      } as any);

      await service.deleteWorkflows(['test-workflow-id'], 'default', { force: true });

      // bulk is called once for the disable-first step, but the actual delete uses individual calls
      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
      expect(mockEsClient.delete).toHaveBeenCalledTimes(1);
    });

    it('should continue even if purge fails', async () => {
      mockHardDeleteSearchSequence();
      mockEsClient.delete.mockResolvedValue({
        _id: 'test-workflow-id',
        result: 'deleted',
      } as any);
      mockEsClient.deleteByQuery.mockRejectedValue(new Error('Index not found'));

      const result = await service.deleteWorkflows(['test-workflow-id'], 'default', {
        force: true,
      });

      expect(result).toEqual({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['test-workflow-id'],
      });
      expect(mockLogger.warn).toHaveBeenCalled();
    });
  });

  describe('getWorkflowStats', () => {
    beforeEach(() => {
      mockEsClient.search.mockClear();
      const mockWorkflowStatsResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
        aggregations: {
          enabled_count: { doc_count: 7 },
          disabled_count: { doc_count: 3 },
        },
      };

      const mockExecutionStatsResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
        aggregations: {
          daily_stats: { buckets: [] },
        },
      };

      // Mock both search calls - first for workflows, then for executions
      mockEsClient.search
        .mockResolvedValueOnce(mockWorkflowStatsResponse as any)
        .mockResolvedValueOnce(mockExecutionStatsResponse as any);
    });

    it('should not include execution stats when includeExecutionStats is false', async () => {
      const result = await service.getWorkflowStats('default', { includeExecutionStats: false });
      expect(result.executions).toBeUndefined();
    });

    it('should include execution stats when includeExecutionStats is true', async () => {
      const result = await service.getWorkflowStats('default', { includeExecutionStats: true });
      expect(result.executions).toEqual([]);
    });

    it('should return workflow statistics', async () => {
      const result = await service.getWorkflowStats('default', { includeExecutionStats: true });

      expect(result).toEqual({
        workflows: {
          enabled: 7,
          disabled: 3,
        },
        executions: [],
      });

      // Verify the workflow stats call
      expect(mockEsClient.search).toHaveBeenNthCalledWith(1, {
        size: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [{ term: { spaceId: 'default' } }],
            must_not: {
              exists: { field: 'deleted_at' },
            },
          },
        },
        aggs: {
          enabled_count: {
            filter: { term: { enabled: true } },
          },
          disabled_count: {
            filter: { term: { enabled: false } },
          },
        },
        track_total_hits: true,
      });

      // Verify the execution stats call
      expect(mockEsClient.search).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          index: WORKFLOWS_EXECUTIONS_INDEX,
          size: 0,
        })
      );
    });
  });

  describe('getWorkflowAggs', () => {
    it('should return workflow aggregations', async () => {
      const mockAggsResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
        aggregations: {
          tags: {
            buckets: [
              { key: 'test', doc_count: 5 },
              { key: 'prod', doc_count: 3 },
            ],
          },
        },
      };

      mockEsClient.search.mockResolvedValue(mockAggsResponse as any);

      const result = await service.getWorkflowAggs(['tags'], 'default');

      expect(result).toEqual({
        tags: [
          { key: 'test', doc_count: 5 },
          { key: 'prod', doc_count: 3 },
        ],
      });

      expect(mockEsClient.search).toHaveBeenCalledWith({
        size: 0,
        index: '.workflows-workflows',
        allow_no_indices: true,
        query: {
          bool: {
            must: [{ term: { spaceId: 'default' } }],
            must_not: {
              exists: { field: 'deleted_at' },
            },
          },
        },
        aggs: {
          tags: {
            terms: {
              field: 'tags',
              size: 100,
            },
          },
        },
        track_total_hits: true,
      });
    });
  });

  describe('getWorkflowExecutions', () => {
    it('should return workflow executions with proper filtering', async () => {
      const mockExecutionsResponse = {
        hits: {
          hits: [
            {
              _id: 'execution-1',
              _source: {
                spaceId: 'default',
                status: 'completed',
                startedAt: '2023-01-01T00:00:00Z',
                error: { type: 'SomeError', message: 'An error occurred' },
                finishedAt: '2023-01-01T00:05:00Z',
                duration: 300000,
                workflowId: 'workflow-1',
                triggeredBy: 'manual',
              },
            },
          ],
          total: { value: 1 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockExecutionsResponse as any);

      const result = await service.getWorkflowExecutions(
        {
          workflowId: 'workflow-1',
        },
        'default'
      );

      expect(result).toEqual({
        results: [
          {
            spaceId: 'default',
            id: 'execution-1',
            stepId: undefined,
            status: 'completed',
            isTestRun: false,
            startedAt: '2023-01-01T00:00:00Z',
            finishedAt: '2023-01-01T00:05:00Z',
            error: { type: 'SomeError', message: 'An error occurred' },
            duration: 300000,
            workflowId: 'workflow-1',
            triggeredBy: 'manual',
          },
        ],
        size: 100,
        page: 1,
        total: 1,
      });

      expect(mockEsClient.search).toHaveBeenCalledWith({
        index: WORKFLOWS_EXECUTIONS_INDEX,
        query: {
          bool: {
            must: expect.arrayContaining([
              { term: { workflowId: 'workflow-1' } },
              {
                bool: {
                  should: [
                    { term: { spaceId: 'default' } },
                    // Backward compatibility for objects without spaceId
                    { bool: { must_not: { exists: { field: 'spaceId' } } } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ]),
          },
        },
        size: 100,
        from: 0,
        sort: [{ createdAt: 'desc' }],
        track_total_hits: true,
      });
    });

    it('should return workflow executions with status filter', async () => {
      const mockExecutionsResponse = {
        hits: {
          hits: [
            {
              _id: 'execution-1',
              _source: {
                spaceId: 'default',
                status: 'completed',
                startedAt: '2023-01-01T00:00:00Z',
                finishedAt: '2023-01-01T00:05:00Z',
                duration: 300000,
                workflowId: 'workflow-1',
                triggeredBy: 'manual',
              },
            },
          ],
          total: { value: 1 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockExecutionsResponse as any);

      await service.getWorkflowExecutions(
        {
          workflowId: 'workflow-1',
          statuses: [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED],
        },
        'default'
      );

      expect(mockEsClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({
            bool: expect.objectContaining({
              must: expect.arrayContaining([
                {
                  terms: {
                    status: [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED],
                  },
                },
              ]),
            }),
          }),
        })
      );
    });

    describe('execution type filter', () => {
      const mockExecutionsResponse = {
        hits: {
          hits: [
            {
              _id: 'execution-1',
              _source: {
                spaceId: 'default',
                status: 'completed',
                startedAt: '2023-01-01T00:00:00Z',
                finishedAt: '2023-01-01T00:05:00Z',
                duration: 300000,
                workflowId: 'workflow-1',
                triggeredBy: 'manual',
              },
            },
          ],
          total: { value: 1 },
        },
      };
      it('should add filter excluding test runs when filter is production', async () => {
        mockEsClient.search.mockResolvedValue(mockExecutionsResponse as any);

        await service.getWorkflowExecutions(
          {
            workflowId: 'workflow-1',
            executionTypes: [ExecutionType.PRODUCTION],
          },
          'default'
        );

        expect(mockEsClient.search).toHaveBeenCalledWith(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                must: expect.arrayContaining([
                  {
                    bool: {
                      should: [
                        { term: { isTestRun: false } },
                        { bool: { must_not: { exists: { field: 'isTestRun' } } } },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                ]),
              }),
            }),
          })
        );
      });

      it('should add filter excluding production runs when filter is test', async () => {
        mockEsClient.search.mockResolvedValue(mockExecutionsResponse as any);

        await service.getWorkflowExecutions(
          {
            workflowId: 'workflow-1',
            executionTypes: [ExecutionType.TEST],
          },
          'default'
        );

        expect(mockEsClient.search).toHaveBeenCalledWith(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                must: expect.arrayContaining([
                  {
                    term: {
                      isTestRun: true,
                    },
                  },
                ]),
              }),
            }),
          })
        );
      });

      it('should not add test/production run related filters if no execution type is specified', async () => {
        mockEsClient.search.mockResolvedValue(mockExecutionsResponse as any);

        await service.getWorkflowExecutions(
          {
            workflowId: 'workflow-1',
            executionTypes: [],
          },
          'default'
        );

        expect(mockEsClient.search).toHaveBeenCalledWith(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                must: expect.not.arrayContaining([
                  {
                    term: {
                      isTestRun: true,
                    },
                  },
                ]),
              }),
            }),
          })
        );
        expect(mockEsClient.search).toHaveBeenCalledWith(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                must: expect.not.arrayContaining([
                  {
                    bool: {
                      should: [
                        { term: { isTestRun: false } },
                        { bool: { must_not: { exists: { field: 'isTestRun' } } } },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                ]),
              }),
            }),
          })
        );
      });
    });

    it('should handle empty results', async () => {
      const mockEmptyResponse = {
        hits: {
          hits: [],
          total: { value: 0 },
        },
      };

      mockEsClient.search.mockResolvedValue(mockEmptyResponse as any);

      const result = await service.getWorkflowExecutions(
        {
          workflowId: 'workflow-1',
        },
        'default'
      );

      expect(result).toEqual({
        results: [],
        size: 100,
        page: 1,
        total: 0,
      });
    });

    it('should handle search errors', async () => {
      const error = new Error('Search failed');
      mockEsClient.search.mockRejectedValue(error);

      await expect(
        service.getWorkflowExecutions(
          {
            workflowId: 'workflow-1',
          },
          'default'
        )
      ).rejects.toThrow('Search failed');
    });
  });

  describe('getStepExecution', () => {
    it('should return step execution when found', async () => {
      const stepExecution = {
        id: 'step-execution-1',
        stepId: 'first-step',
        workflowRunId: 'execution-1',
        workflowId: 'workflow-1',
        spaceId: 'default',
        status: 'completed',
        startedAt: '2023-01-01T00:00:00.000Z',
        completedAt: '2023-01-01T00:00:01.000Z',
      };

      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [{ _source: stepExecution, _index: 'workflows-steps', _id: 'step-execution-1' }],
          total: { value: 1 },
        },
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      } as any);

      const result = await service.getStepExecution(
        { executionId: 'execution-1', id: 'first-step' },
        'default'
      );

      expect(result).toEqual(stepExecution);
      expect(mockEsClient.search).toHaveBeenCalledWith({
        index: WORKFLOWS_STEP_EXECUTIONS_INDEX,
        query: {
          bool: {
            must: [
              { term: { workflowRunId: 'execution-1' } },
              { term: { id: 'first-step' } },
              { term: { spaceId: 'default' } },
            ],
          },
        },
        size: 1,
        track_total_hits: false,
      });
    });

    it('should return null when step execution not found', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [],
          total: { value: 0 },
        },
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      } as any);

      const result = await service.getStepExecution(
        { executionId: 'execution-1', id: 'first-step' },
        'default'
      );

      expect(result).toBeNull();
    });
  });

  describe('getWorkflowExecution', () => {
    it('should return workflow execution with steps, excluding I/O by default', async () => {
      // Mock the get call for execution (using direct GET by ID)
      const mockExecutionGetResponse = {
        _id: 'execution-1',
        _source: {
          spaceId: 'default',
          status: 'completed',
          startedAt: '2023-01-01T00:00:00Z',
          finishedAt: '2023-01-01T00:05:00Z',
          duration: 300000,
          workflowId: 'workflow-1',
          triggeredBy: 'manual',
          definition: { steps: [] },
        },
      };

      const mockStepExecutionsResponse = {
        hits: {
          hits: [
            {
              _id: 'step-1',
              _source: {
                spaceId: 'default',
                executionId: 'execution-1',
                stepName: 'first-step',
                status: 'completed',
                startedAt: '2023-01-01T00:00:00Z',
                finishedAt: '2023-01-01T00:01:00Z',
              },
            },
          ],
          total: { value: 1 },
        },
      };

      // Mock get for execution and search for step executions
      mockEsClient.get.mockResolvedValueOnce(mockExecutionGetResponse as any);
      mockEsClient.search.mockResolvedValueOnce(mockStepExecutionsResponse as any);

      const result = await service.getWorkflowExecution('execution-1', 'default');

      expect(result).toBeDefined();
      expect(result!.id).toBe('execution-1');
      expect(result!.status).toBe('completed');

      // Verify the execution get call (now uses GET instead of search)
      expect(mockEsClient.get).toHaveBeenCalledWith({
        index: WORKFLOWS_EXECUTIONS_INDEX,
        id: 'execution-1',
      });

      // Verify the step executions search call (includeInput/includeOutput default to false)
      expect(mockEsClient.search).toHaveBeenCalledWith({
        index: WORKFLOWS_STEP_EXECUTIONS_INDEX,
        query: {
          match: { workflowRunId: 'execution-1' },
        },
        _source: { excludes: ['input', 'output'] },
        sort: 'startedAt:desc',
        size: 10000,
      });
    });

    it('should return null when execution not found (404)', async () => {
      // Mock 404 error for document not found
      const notFoundError = new Error('Not Found') as Error & { meta?: { statusCode?: number } };
      notFoundError.meta = { statusCode: 404 };
      mockEsClient.get.mockRejectedValueOnce(notFoundError);

      const result = await service.getWorkflowExecution('non-existent', 'default');

      expect(result).toBeNull();
    });

    it('should return null when spaceId does not match', async () => {
      // Mock execution with different spaceId
      const mockExecutionGetResponse = {
        _id: 'execution-1',
        _source: {
          spaceId: 'different-space',
          status: 'completed',
        },
      };

      mockEsClient.get.mockResolvedValueOnce(mockExecutionGetResponse as any);

      const result = await service.getWorkflowExecution('execution-1', 'default');

      expect(result).toBeNull();
    });

    it('should handle get errors', async () => {
      const error = new Error('Get failed');
      mockEsClient.get.mockRejectedValue(error);

      await expect(service.getWorkflowExecution('execution-1', 'default')).rejects.toThrow(
        'Get failed'
      );
    });
  });

  describe('getAvailableConnectors', () => {
    let mockActionsClient: jest.Mocked<IUnsecuredActionsClient>;
    let mockActionsClientWithRequest: jest.Mocked<PublicMethodsOf<ActionsClient>>;
    let mockRequest: any;

    beforeEach(async () => {
      mockRequest = {
        auth: {
          credentials: {
            username: 'test-user',
          },
        },
      };

      mockActionsClient = {
        getAll: jest.fn(),
        execute: jest.fn(),
        bulkEnqueueExecution: jest.fn(),
      } as any;

      mockActionsClientWithRequest = {
        listTypes: jest.fn(),
        getAll: jest.fn(),
      } as any;

      // Update the mocks to return our specific instances
      const mockGetActionsClient = jest.fn().mockResolvedValue(mockActionsClient);
      const mockGetActionsClientWithRequest = jest
        .fn()
        .mockResolvedValue(mockActionsClientWithRequest);

      // Re-initialize service with new mocks
      const getCoreStart = jest.fn().mockResolvedValue({
        ...coreMock.createStart(),
        elasticsearch: {
          client: {
            asInternalUser: mockEsClient,
          },
        },
      });
      const getPluginsStart = jest.fn().mockResolvedValue({
        workflowsExecutionEngine: workflowsExecutionEngineMock.createStart(),
        actions: {
          getUnsecuredActionsClient: mockGetActionsClient,
          getActionsClientWithRequest: mockGetActionsClientWithRequest,
        },
        workflowsExtensions: {
          getAllTriggerDefinitions: jest.fn().mockReturnValue([]),
        },
      });

      service = new WorkflowsService(mockLogger, getCoreStart, getPluginsStart);
      service.setSecurityService(mockSecurity);

      // Wait for initialization to complete
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    it('should return connectors grouped by type with instances', async () => {
      const mockActionTypes = [
        {
          id: '.slack',
          name: 'Slack',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
        {
          id: '.email',
          name: 'Email',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
      ];

      const mockConnectors = [
        {
          id: 'connector-1',
          name: 'My Slack Connector',
          actionTypeId: '.slack',
          isPreconfigured: false,
          isDeprecated: false,
        },
        {
          id: 'connector-2',
          name: 'My Email Connector',
          actionTypeId: '.email',
          isPreconfigured: false,
          isDeprecated: false,
        },
      ];

      mockActionsClient.getAll.mockResolvedValue(mockConnectors as any);
      mockActionsClientWithRequest.listTypes.mockResolvedValue(mockActionTypes as any);

      const result = await service.getAvailableConnectors('default', mockRequest);

      expect(result.totalConnectors).toBe(2);
      expect(result.connectorTypes['.slack']).toBeDefined();
      expect(result.connectorTypes['.email']).toBeDefined();

      expect(result.connectorTypes['.slack']).toEqual({
        actionTypeId: '.slack',
        displayName: 'Slack',
        instances: [
          {
            id: 'connector-1',
            name: 'My Slack Connector',
            isPreconfigured: false,
            isDeprecated: false,
          },
        ],
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic',
      });

      expect(result.connectorTypes['.email']).toEqual({
        actionTypeId: '.email',
        displayName: 'Email',
        instances: [
          {
            id: 'connector-2',
            name: 'My Email Connector',
            isPreconfigured: false,
            isDeprecated: false,
          },
        ],
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic',
      });

      expect(mockActionsClient.getAll).toHaveBeenCalledWith('default');
      expect(mockActionsClientWithRequest.listTypes).toHaveBeenCalledWith({
        featureId: expect.any(String),
        includeSystemActionTypes: false,
      });
    });

    it('should include action types without connectors', async () => {
      const mockActionTypes = [
        {
          id: '.slack',
          name: 'Slack',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
        {
          id: '.email',
          name: 'Email',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
      ];

      const mockConnectors = [
        {
          id: 'connector-1',
          name: 'My Slack Connector',
          actionTypeId: '.slack',
          isPreconfigured: false,
          isDeprecated: false,
        },
      ];

      mockActionsClient.getAll.mockResolvedValue(mockConnectors as any);
      mockActionsClientWithRequest.listTypes.mockResolvedValue(mockActionTypes as any);

      const result = await service.getAvailableConnectors('default', mockRequest);

      expect(result.totalConnectors).toBe(1);
      expect(result.connectorTypes['.slack']).toBeDefined();
      expect(result.connectorTypes['.email']).toBeDefined();

      // Slack has an instance
      expect(result.connectorTypes['.slack'].instances).toHaveLength(1);

      // Email has no instances but still appears
      expect(result.connectorTypes['.email'].instances).toHaveLength(0);
      expect(result.connectorTypes['.email'].actionTypeId).toBe('.email');
      expect(result.connectorTypes['.email'].displayName).toBe('Email');
    });

    it('should handle multiple connectors of the same type', async () => {
      const mockActionTypes = [
        {
          id: '.slack',
          name: 'Slack',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
      ];

      const mockConnectors = [
        {
          id: 'connector-1',
          name: 'Slack Connector 1',
          actionTypeId: '.slack',
          isPreconfigured: false,
          isDeprecated: false,
        },
        {
          id: 'connector-2',
          name: 'Slack Connector 2',
          actionTypeId: '.slack',
          isPreconfigured: true,
          isDeprecated: false,
        },
        {
          id: 'connector-3',
          name: 'Slack Connector 3',
          actionTypeId: '.slack',
          isPreconfigured: false,
          isDeprecated: true,
        },
      ];

      mockActionsClient.getAll.mockResolvedValue(mockConnectors as any);
      mockActionsClientWithRequest.listTypes.mockResolvedValue(mockActionTypes as any);

      const result = await service.getAvailableConnectors('default', mockRequest);

      expect(result.totalConnectors).toBe(3);
      expect(result.connectorTypes['.slack'].instances).toHaveLength(3);
      expect(result.connectorTypes['.slack'].instances).toEqual([
        {
          id: 'connector-1',
          name: 'Slack Connector 1',
          isPreconfigured: false,
          isDeprecated: false,
        },
        {
          id: 'connector-2',
          name: 'Slack Connector 2',
          isPreconfigured: true,
          isDeprecated: false,
        },
        {
          id: 'connector-3',
          name: 'Slack Connector 3',
          isPreconfigured: false,
          isDeprecated: true,
        },
      ]);
    });

    it('should handle empty connectors and action types', async () => {
      mockActionsClient.getAll.mockResolvedValue([]);
      mockActionsClientWithRequest.listTypes.mockResolvedValue([]);

      const result = await service.getAvailableConnectors('default', mockRequest);

      expect(result.totalConnectors).toBe(0);
      expect(result.connectorTypes).toEqual({});
    });

    it('should handle connectors with action types not in the list', async () => {
      const mockActionTypes = [
        {
          id: '.slack',
          name: 'Slack',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
      ];

      const mockConnectors = [
        {
          id: 'connector-1',
          name: 'My Slack Connector',
          actionTypeId: '.slack',
          isPreconfigured: false,
          isDeprecated: false,
        },
        {
          id: 'connector-2',
          name: 'Unknown Connector',
          actionTypeId: '.unknown',
          isPreconfigured: false,
          isDeprecated: false,
        },
      ];

      mockActionsClient.getAll.mockResolvedValue(mockConnectors as any);
      mockActionsClientWithRequest.listTypes.mockResolvedValue(mockActionTypes as any);

      const result = await service.getAvailableConnectors('default', mockRequest);

      expect(result.totalConnectors).toBe(2);
      // Only .slack should be in connectorTypes since .unknown is not in actionTypes
      expect(result.connectorTypes['.slack']).toBeDefined();
      expect(result.connectorTypes['.unknown']).toBeUndefined();
      // The .slack connector should still be included
      expect(result.connectorTypes['.slack'].instances).toHaveLength(1);
    });

    it('should call both getAll and listTypes in parallel', async () => {
      const mockActionTypes = [
        {
          id: '.slack',
          name: 'Slack',
          enabled: true,
          enabledInConfig: true,
          enabledInLicense: true,
          minimumLicenseRequired: 'basic',
        },
      ];

      const mockConnectors: any[] = [];

      mockActionsClient.getAll.mockResolvedValue(mockConnectors);
      mockActionsClientWithRequest.listTypes.mockResolvedValue(mockActionTypes as any);

      await service.getAvailableConnectors('default', mockRequest);

      // Verify both methods were called
      expect(mockActionsClient.getAll).toHaveBeenCalled();
      expect(mockActionsClientWithRequest.listTypes).toHaveBeenCalled();

      // Verify they were called with correct parameters
      expect(mockActionsClient.getAll).toHaveBeenCalledWith('default');
      expect(mockActionsClientWithRequest.listTypes).toHaveBeenCalledWith({
        featureId: expect.any(String),
        includeSystemActionTypes: false,
      });
    });
  });

  describe('validateWorkflowId', () => {
    const mockRequest = {
      auth: { credentials: { username: 'test-user' } },
    } as any;

    const makeCommand = (id: string) => ({
      yaml: 'name: Test Workflow\nenabled: true\ndefinition:\n  triggers: []',
      id,
    });

    const expectValid = async (id: string) => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: id } as any);
      await expect(
        service.createWorkflow(makeCommand(id), 'default', mockRequest)
      ).resolves.toBeDefined();
    };

    const expectInvalid = async (id: string) => {
      await expect(
        service.createWorkflow(makeCommand(id), 'default', mockRequest)
      ).rejects.toMatchObject({
        name: 'WorkflowValidationError',
        message: `Invalid workflow ID format. Expected format: lowercase alphanumeric characters with optional hyphens in the middle, received: ${id}`,
        statusCode: 400,
      });
      expect(mockEsClient.index).not.toHaveBeenCalled();
    };

    it.each([
      ['hyphenated semantic', 'security-alert-enrichment'],
      ['short hyphenated', 'daily-log-cleanup'],
      ['simple semantic', 'user-onboarding'],
      ['numeric suffix', 'incident-response-2024'],
      ['3-character minimum', 'dev'],
      ['4-character', 'test'],
      ['environment-style', 'prod'],
      ['plain UUID', '550e8400-e29b-41d4-a716-446655440000'],
      ['workflow-{uuid} format', 'workflow-550e8400-e29b-41d4-a716-446655440000'],
      ['version suffix', 'backup-v2'],
      ['year suffix', 'migration-2024'],
    ])('should accept valid %s ID: %s', async (_label, id) => {
      await expectValid(id);
    });

    it.each([
      ['contains @', 'alert@notification'],
      ['contains spaces', 'alert notification'],
      ['contains dots', 'alert.process'],
      ['starts with hyphen', '-alert'],
      ['ends with hyphen', 'alert-'],
      ['starts with underscore', '_alert'],
      ['ends with underscore', 'alert_'],
      ['uppercase mixed-case', 'Security-Alert-Enrichment'],
      ['snake_case', 'process_security_alerts'],
      ['snake_case multi-segment', 'analyze_user_behavior'],
    ])('should reject invalid ID (%s): %s', async (_label, id) => {
      await expectInvalid(id);
    });

    it('should skip validation and auto-generate a slug ID when empty string is provided', async () => {
      // An empty string is falsy, so the `if (workflow.id)` guard in createWorkflow
      // skips validateWorkflowId entirely and derives a slug from the workflow name.
      // The YAML in makeCommand has name "Test Workflow" which doesn't pass schema
      // validation, so the default name "Untitled workflow" is used -> "untitled-workflow".
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'untitled-workflow' } as any);

      const result = await service.createWorkflow(makeCommand(''), 'default', mockRequest);

      expect(result.id).toBe('untitled-workflow');
      expect(mockEsClient.index).toHaveBeenCalled();
    });
  });

  describe('generateWorkflowId (via createWorkflow)', () => {
    const mockRequest = {
      auth: { credentials: { username: 'test-user' } },
    } as any;

    const validYaml = (name: string) => `
name: ${name}
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

    it('should derive a slug-based ID from the workflow name', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'my-workflow' } as any);

      const result = await service.createWorkflow(
        { yaml: validYaml('My Workflow') },
        'default',
        mockRequest
      );

      expect(mockEsClient.index).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'my-workflow' })
      );
      expect(result.id).toBe('my-workflow');
    });

    it('should fall back to workflow-{uuid} when slug is too short', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'workflow-auto' } as any);

      await service.createWorkflow({ yaml: validYaml('Hi') }, 'default', mockRequest);

      const indexCall = mockEsClient.index.mock.calls[0][0] as { id: string };
      expect(indexCall.id).toMatch(/^workflow-[0-9a-f-]+$/);
    });

    it('should fall back to workflow-{uuid} when name has only special characters', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'workflow-auto' } as any);

      await service.createWorkflow({ yaml: validYaml('"!!!"') }, 'default', mockRequest);

      const indexCall = mockEsClient.index.mock.calls[0][0] as { id: string };
      expect(indexCall.id).toMatch(/^workflow-[0-9a-f-]+$/);
    });

    it('should strip diacritics and produce a valid slug', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'alerte-securite' } as any);

      await service.createWorkflow({ yaml: validYaml('Alèrte Sécurité') }, 'default', mockRequest);

      const indexCall = mockEsClient.index.mock.calls[0][0] as { id: string };
      expect(indexCall.id).toBe('alerte-securite');
    });
  });

  // Detailed collision/suffix/truncation/UUID-fallback tests live in workflow_id_resolver.test.ts.
  // These smoke tests verify the service wiring (resolver is called and result is used).
  describe('resolveUniqueWorkflowIds wiring (via createWorkflow)', () => {
    const mockRequest = {
      auth: { credentials: { username: 'test-user' } },
    } as any;

    const validYaml = `
name: My Workflow
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

    it('should use base slug when no collision exists', async () => {
      mockEsClient.search.mockResolvedValue({ hits: { hits: [] } } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'my-workflow' } as any);

      const result = await service.createWorkflow({ yaml: validYaml }, 'default', mockRequest);

      expect(result.id).toBe('my-workflow');
    });

    it('should use suffixed ID when base slug collides', async () => {
      mockEsClient.search.mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'my-workflow',
              _source: {
                name: 'Existing',
                enabled: true,
                spaceId: 'default',
                yaml: 'name: Existing',
                valid: true,
                created_at: '2023-01-01T00:00:00.000Z',
                updated_at: '2023-01-01T00:00:00.000Z',
                createdBy: 'test-user',
                lastUpdatedBy: 'test-user',
              },
            },
          ],
        },
      } as any);
      mockEsClient.index.mockResolvedValue({ _id: 'my-workflow-1' } as any);

      const result = await service.createWorkflow({ yaml: validYaml }, 'default', mockRequest);

      expect(result.id).toBe('my-workflow-1');
    });
  });

  describe('bulkCreateWorkflows same-name collision', () => {
    const mockRequest = {
      auth: { credentials: { username: 'test-user' } },
    } as any;

    it('should deduplicate in-batch IDs when two workflows have the same name', async () => {
      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [
          { create: { _id: 'duplicate-name', status: 201 } },
          { create: { _id: 'duplicate-name-1', status: 201 } },
        ],
        took: 10,
      } as any);

      const yaml = `
name: Duplicate Name
triggers:
  - type: manual
steps:
  - type: console
    name: step-one
    with:
      message: "Hello"
`;

      const result = await service.bulkCreateWorkflows(
        [{ yaml }, { yaml }],
        'default',
        mockRequest
      );

      const bulkCall = mockEsClient.bulk.mock.calls[0][0] as {
        operations: Array<{ create: { _id: string } }>;
      };
      const ids = bulkCall.operations
        .filter((op): op is { create: { _id: string } } => 'create' in op)
        .map((op) => op.create._id);

      // First workflow keeps the original slug, second gets a suffix
      expect(ids[0]).toBe('duplicate-name');
      expect(ids[1]).toBe('duplicate-name-1');

      expect(result.created).toHaveLength(2);
    });
  });

  describe('validateWorkflow', () => {
    const mockRequest = {} as any;

    it('should resolve the schema and delegate to validateWorkflowYaml', async () => {
      const mockSchema = z.object({ name: z.string() });
      jest.spyOn(service, 'getWorkflowZodSchema').mockResolvedValue(mockSchema);

      const result = await service.validateWorkflow('name: Test', 'my-space', mockRequest);

      expect(service.getWorkflowZodSchema).toHaveBeenCalledWith(
        { loose: false },
        'my-space',
        mockRequest
      );
      expect(result.valid).toBe(true);
      expect(result.diagnostics).toEqual([]);
    });
  });

  describe('disableAllWorkflows', () => {
    it('should return zero counts when no enabled workflows exist', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0 } },
      } as any);

      const result = await service.disableAllWorkflows();

      expect(result).toEqual({ total: 0, disabled: 0, failures: [] });
      const searchQuery = mockEsClient.search.mock.calls[0][0] as any;
      expect(searchQuery.query.bool.must).toEqual([{ term: { enabled: true } }]);
    });

    it('should scope search to spaceId when provided', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0 } },
      } as any);

      await service.disableAllWorkflows('my-space');

      const searchQuery = mockEsClient.search.mock.calls[0][0] as any;
      expect(searchQuery.query.bool.must).toEqual([
        { term: { enabled: true } },
        { term: { spaceId: 'my-space' } },
      ]);
    });

    it('should bulk-disable all enabled workflows and unschedule tasks', async () => {
      const enabledWorkflows = [
        {
          _id: 'wf-1',
          _source: {
            ...mockWorkflowDocument._source,
            name: 'Workflow 1',
            enabled: true,
            yaml: 'name: Workflow 1\nenabled: true',
          },
        },
        {
          _id: 'wf-2',
          _source: {
            ...mockWorkflowDocument._source,
            name: 'Workflow 2',
            enabled: true,
            yaml: 'name: Workflow 2\nenabled: true',
          },
        },
      ];

      mockEsClient.search.mockResolvedValue({
        hits: { hits: enabledWorkflows, total: { value: 2 } },
      } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [{ index: { _id: 'wf-1', status: 200 } }, { index: { _id: 'wf-2', status: 200 } }],
      } as any);

      const result = await service.disableAllWorkflows();

      expect(result.total).toBe(2);
      expect(result.disabled).toBe(2);
      expect(result.failures).toEqual([]);

      expect(mockEsClient.bulk).toHaveBeenCalledTimes(1);
      const bulkCall = mockEsClient.bulk.mock.calls[0][0] as any;
      expect(bulkCall.refresh).toBe(true);

      const docs = bulkCall.operations.filter((op: any) => op.enabled !== undefined);
      expect(docs).toHaveLength(2);
      expect(docs[0].enabled).toBe(false);
      expect(docs[1].enabled).toBe(false);
    });

    it('should report failures for individual bulk operation errors', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: {
                ...mockWorkflowDocument._source,
                enabled: true,
                yaml: 'name: Test\nenabled: true',
              },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: true,
        items: [{ index: { _id: 'wf-1', status: 500, error: { reason: 'index_closed' } } }],
      } as any);

      const result = await service.disableAllWorkflows();

      expect(result.total).toBe(1);
      expect(result.disabled).toBe(0);
      expect(result.failures).toEqual([{ id: 'wf-1', error: 'index_closed' }]);
    });

    it('should handle bulk API errors gracefully', async () => {
      mockEsClient.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'wf-1',
              _source: {
                ...mockWorkflowDocument._source,
                enabled: true,
                yaml: 'name: Test\nenabled: true',
              },
            },
          ],
          total: { value: 1 },
        },
      } as any);

      mockEsClient.bulk.mockRejectedValue(new Error('cluster unavailable'));

      const result = await service.disableAllWorkflows();

      expect(result.total).toBe(1);
      expect(result.disabled).toBe(0);
      expect(result.failures).toEqual([{ id: 'wf-1', error: 'cluster unavailable' }]);
    });

    it('should paginate through all enabled workflows using search_after', async () => {
      const makeHit = (id: string, sortValue: number) => ({
        _id: id,
        _source: {
          ...mockWorkflowDocument._source,
          name: `Workflow ${id}`,
          enabled: true,
          yaml: `name: Workflow ${id}\nenabled: true`,
        },
        sort: [sortValue, 0],
      });

      const page1Hits = Array.from({ length: 1000 }, (_, i) => makeHit(`wf-${i}`, 1000 - i));
      const page2Hits = [makeHit('wf-1000', 0), makeHit('wf-1001', -1)];

      mockEsClient.search
        .mockResolvedValueOnce({
          hits: { hits: page1Hits, total: { value: 1002 } },
        } as any)
        .mockResolvedValueOnce({
          hits: { hits: page2Hits },
        } as any);

      mockEsClient.bulk.mockResolvedValue({
        errors: false,
        items: [],
      } as any);

      const result = await service.disableAllWorkflows();

      expect(mockEsClient.search).toHaveBeenCalledTimes(2);
      const secondSearchCall = mockEsClient.search.mock.calls[1][0] as any;
      expect(secondSearchCall.search_after).toEqual([1, 0]);

      expect(result.total).toBe(1002);
      expect(mockEsClient.bulk).toHaveBeenCalledTimes(2);
    });

    it("should unschedule tasks per page with only that page's disabled IDs", async () => {
      const mockTaskScheduler = {
        bulkUnscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        scheduleWorkflowTask: jest.fn(),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      const makeHitWithSort = (id: string, sortValue: number) => ({
        _id: id,
        _source: {
          ...mockWorkflowDocument._source,
          name: `Workflow ${id}`,
          enabled: true,
          yaml: `name: Workflow ${id}\nenabled: true`,
        },
        sort: [sortValue, 0],
      });

      const page1Hits = Array.from({ length: 1000 }, (_, i) =>
        makeHitWithSort(`wf-${i}`, 1000 - i)
      );
      const page2Hits = [makeHitWithSort('wf-1000', 0), makeHitWithSort('wf-1001', -1)];

      mockEsClient.search
        .mockResolvedValueOnce({ hits: { hits: page1Hits, total: { value: 1002 } } } as any)
        .mockResolvedValueOnce({ hits: { hits: page2Hits } } as any);

      const page1Items = page1Hits.map((h) => ({ index: { _id: h._id, status: 200 } }));
      const page2Items = page2Hits.map((h) => ({ index: { _id: h._id, status: 200 } }));

      mockEsClient.bulk
        .mockResolvedValueOnce({ errors: false, items: page1Items } as any)
        .mockResolvedValueOnce({ errors: false, items: page2Items } as any);

      await service.disableAllWorkflows();

      expect(mockTaskScheduler.bulkUnscheduleWorkflowTasks).toHaveBeenCalledTimes(2);
      expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();

      expect(mockTaskScheduler.bulkUnscheduleWorkflowTasks.mock.calls[0][0]).toEqual(
        page1Hits.map((h) => h._id)
      );
      expect(mockTaskScheduler.bulkUnscheduleWorkflowTasks.mock.calls[1][0]).toEqual([
        'wf-1000',
        'wf-1001',
      ]);
    });

    it('should not call unschedule when no workflows were disabled', async () => {
      const mockTaskScheduler = {
        bulkUnscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        unscheduleWorkflowTasks: jest.fn().mockResolvedValue(undefined),
        scheduleWorkflowTask: jest.fn(),
      };
      service.setTaskScheduler(mockTaskScheduler as any);

      mockEsClient.search.mockResolvedValue({
        hits: { hits: [], total: { value: 0 } },
      } as any);

      await service.disableAllWorkflows();

      expect(mockTaskScheduler.bulkUnscheduleWorkflowTasks).not.toHaveBeenCalled();
      expect(mockTaskScheduler.unscheduleWorkflowTasks).not.toHaveBeenCalled();
    });
  });
});
