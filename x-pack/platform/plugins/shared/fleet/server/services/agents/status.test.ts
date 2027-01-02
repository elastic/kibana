/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as EsErrors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';

import { AGENTS_INDEX } from '../../../common';

import { createAppContextStartContractMock } from '../../mocks';

import { AgentRequestInvalidError } from '../../errors';
import { appContextService } from '../app_context';

import {
  getAgentStatusForAgentPolicy,
  getIncomingDataByAgentsId,
  getIncomingDataByDataStreams,
} from './status';

jest.mock('../spaces/helpers', () => ({
  ...jest.requireActual('../spaces/helpers'),
  isSpaceAwarenessEnabled: jest.fn().mockResolvedValue(false),
}));

describe('getAgentStatusForAgentPolicy', () => {
  beforeEach(async () => {
    const soClient = {
      find: jest.fn().mockResolvedValue({
        saved_objects: [
          {
            id: 'agentPolicyId',
            attributes: {
              name: 'Policy 1',
            },
          },
        ],
      }),
    };
    appContextService.start(
      createAppContextStartContractMock({}, false, {
        withoutSpaceExtensions: soClient as any,
      })
    );
  });

  afterEach(() => {
    appContextService.stop();
  });

  it('should return agent status for agent policy', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        aggregations: {
          status: {
            buckets: [
              {
                key: 'online',
                doc_count: 1,
              },
              {
                key: 'error',
                doc_count: 2,
              },
            ],
          },
        },
      }),
    };

    const soClient = {
      find: jest.fn().mockResolvedValue({
        saved_objects: [
          {
            id: 'agentPolicyId',
            attributes: {
              name: 'Policy 1',
            },
          },
        ],
      }),
    };
    const agentPolicyId = 'agentPolicyId';
    const filterKuery = 'filterKuery';
    const spaceId = 'spaceId';

    const result = await getAgentStatusForAgentPolicy(
      esClient as any,
      soClient as any,
      agentPolicyId,
      filterKuery,
      spaceId
    );

    expect(result).toEqual(
      expect.objectContaining({
        active: 3,
        all: 3,
        error: 2,
        events: 0,
        inactive: 0,
        offline: 0,
        online: 1,
        other: 0,
        total: 3,
        unenrolled: 0,
        updating: 0,
      })
    );

    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('retries on 503', async () => {
    const esClient = {
      search: jest
        .fn()
        .mockRejectedValueOnce(
          new EsErrors.ResponseError({ warnings: [], meta: {} as any, statusCode: 503 })
        )
        .mockResolvedValue({
          aggregations: {
            status: {
              buckets: [
                {
                  key: 'online',
                  doc_count: 1,
                },
                {
                  key: 'error',
                  doc_count: 2,
                },
              ],
            },
          },
        }),
    };

    const soClient = {
      find: jest.fn().mockResolvedValue({
        saved_objects: [
          {
            id: 'agentPolicyId',
            attributes: {
              name: 'Policy 1',
            },
          },
        ],
      }),
    };
    const agentPolicyId = 'agentPolicyId';
    const filterKuery = 'filterKuery';
    const spaceId = 'spaceId';

    const result = await getAgentStatusForAgentPolicy(
      esClient as any,
      soClient as any,
      agentPolicyId,
      filterKuery,
      spaceId
    );

    expect(result).toEqual(
      expect.objectContaining({
        active: 3,
        all: 3,
        error: 2,
        events: 0,
        inactive: 0,
        offline: 0,
        online: 1,
        other: 0,
        total: 3,
        unenrolled: 0,
        updating: 0,
      })
    );

    expect(esClient.search).toHaveBeenCalledTimes(2);
  });

  it('calls esClient.search with correct parameters when agentPolicyIds are provided', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        aggregations: {
          status: {
            buckets: [
              { key: 'online', doc_count: 2 },
              { key: 'error', doc_count: 1 },
            ],
          },
        },
      }),
    };

    const soClient = {
      find: jest.fn().mockResolvedValue({
        saved_objects: [
          { id: 'agentPolicyId1', attributes: { name: 'Policy 1' } },
          { id: 'agentPolicyId2', attributes: { name: 'Policy 2' } },
        ],
      }),
    };
    const agentPolicyIds = ['agentPolicyId1', 'agentPolicyId2'];
    const filterKuery = 'filterKuery';
    const spaceId = 'spaceId';

    await getAgentStatusForAgentPolicy(
      esClient as any,
      soClient as any,
      undefined,
      filterKuery,
      spaceId,
      agentPolicyIds
    );

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: AGENTS_INDEX,
        size: 0,
        query: expect.objectContaining({
          bool: expect.objectContaining({
            must: expect.arrayContaining([
              expect.objectContaining({
                bool: expect.objectContaining({
                  should: expect.arrayContaining([{ terms: { policy_base_id: agentPolicyIds } }]),
                }),
              }),
            ]),
          }),
        }),
        aggregations: expect.objectContaining({
          status: expect.objectContaining({
            terms: expect.objectContaining({
              field: 'status',
              size: expect.any(Number),
            }),
          }),
        }),
        timeout: expect.any(String),
      })
    );
  });

  it('matches version-specific policy variants when a single agentPolicyId is provided', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        aggregations: {
          status: {
            buckets: [{ key: 'online', doc_count: 1 }],
          },
        },
      }),
    };

    const soClient = {
      find: jest.fn().mockResolvedValue({
        saved_objects: [{ id: 'agentPolicyId', attributes: { name: 'Policy 1' } }],
      }),
    };

    await getAgentStatusForAgentPolicy(esClient as any, soClient as any, 'agentPolicyId');

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({
          bool: expect.objectContaining({
            must: expect.arrayContaining([
              expect.objectContaining({
                bool: expect.objectContaining({
                  should: expect.arrayContaining([{ term: { policy_base_id: 'agentPolicyId' } }]),
                }),
              }),
            ]),
          }),
        }),
      })
    );
  });

  it('searches free text terms in the filter kuery on agent fields only', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        aggregations: { status: { buckets: [] } },
      }),
    };
    const soClient = {
      find: jest.fn().mockResolvedValue({ saved_objects: [] }),
    };

    await getAgentStatusForAgentPolicy(esClient as any, soClient as any, undefined, 'host*');

    const serializedQuery = JSON.stringify(esClient.search.mock.calls[0][0].query);
    expect(serializedQuery).not.toMatch(/"query_string":\{"query"/);
    expect(serializedQuery).toContain(
      '{"query_string":{"fields":["local_metadata.host.hostname"],"query":"host*"}}'
    );
  });

  it('rejects a filter kuery that references a field outside the agent queryable mappings', async () => {
    const esClient = { search: jest.fn() };
    const soClient = {
      find: jest.fn().mockResolvedValue({ saved_objects: [] }),
    };

    await expect(
      getAgentStatusForAgentPolicy(esClient as any, soClient as any, undefined, 'not_a_field:foo')
    ).rejects.toThrow(AgentRequestInvalidError);
    expect(esClient.search).not.toHaveBeenCalled();
  });

  it('accepts a filter kuery on agent queryable fields, including the SO attribute prefix', async () => {
    const esClient = {
      search: jest.fn().mockResolvedValue({
        aggregations: { status: { buckets: [] } },
      }),
    };
    const soClient = {
      find: jest.fn().mockResolvedValue({ saved_objects: [] }),
    };

    await getAgentStatusForAgentPolicy(
      esClient as any,
      soClient as any,
      undefined,
      'fleet-agents.agent.version:8.15.0 and policy_id:"policy-1"'
    );

    const serializedQuery = JSON.stringify(esClient.search.mock.calls[0][0].query);
    expect(serializedQuery).toContain('"agent.version":"8.15.0"');
    expect(serializedQuery).toContain('"policy_id":"policy-1"');
  });
});

describe('getIncomingDataByAgentsId', () => {
  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterEach(() => {
    appContextService.stop();
  });

  it('should work with a large set of datastream patterns', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);

    const agentsIds = ['agentId1', 'agentId2'];
    const dataStreamPattern = [...Array(100)].map((_, i) => `test-${i}-*`).join(',');

    esClient.search.mockReturnValueOnce({
      hits: {},
      aggregations: {
        agent_ids: {
          buckets: [{ key: 'agentId1', doc_count: 1 }],
        },
      },
    } as any);

    const result = await getIncomingDataByAgentsId({
      esClient,
      agentsIds,
      dataStreamPattern,
    });

    expect(esClient.security.hasPrivileges).toHaveBeenCalledTimes(1);

    expect(result).toEqual({
      items: [
        {
          agentId1: { data: true },
        },
        {
          agentId2: { data: false },
        },
      ],
      dataPreview: [],
    });
  });

  it('should filter by event.ingested rather than @timestamp', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;

    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    esClient.search.mockReturnValueOnce({
      hits: {},
      aggregations: { agent_ids: { buckets: [] } },
    } as any);

    await getIncomingDataByAgentsId({
      esClient,
      agentsIds: ['agentId1'],
      dataStreamPattern: 'logs-*',
    });

    const searchArgs = esClient.search.mock.calls[0][0] as any;
    const rangeFilter = searchArgs.query.bool.filter.find((f: any) => f.range);
    expect(Object.keys(rangeFilter.range)).toEqual(['event.ingested']);
  });
});

describe('getIncomingDataByDataStreams', () => {
  beforeEach(() => {
    appContextService.start(createAppContextStartContractMock());
  });

  afterEach(() => {
    appContextService.stop();
  });

  it('queries only the given pattern with the event.ingested recency filter, no agent.id filter or aggregation', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    esClient.search.mockReturnValueOnce({ hits: { total: { value: 0 } } } as any);

    await getIncomingDataByDataStreams({
      esClient,
      agentId: 'agent-1',
      dataStreamPattern: 'metrics-supabase.metrics.otel-production',
    });

    const searchArgs = esClient.search.mock.calls[0][0] as any;
    expect(searchArgs.index).toBe('metrics-supabase.metrics.otel-production');
    expect(searchArgs.aggs).toBeUndefined();
    expect(searchArgs.query.bool.filter).toEqual([
      { range: { 'event.ingested': { gte: 'now-5m', lte: 'now' } } },
    ]);
  });

  it('sets ignore_unavailable so a not-yet-created namespace-scoped data stream reports zero hits instead of throwing', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    esClient.search.mockReturnValueOnce({ hits: { total: { value: 0 } } } as any);

    await getIncomingDataByDataStreams({
      esClient,
      agentId: 'agent-1',
      dataStreamPattern: 'metrics-supabase.metrics.otel-production',
    });

    const searchArgs = esClient.search.mock.calls[0][0] as any;
    expect(searchArgs.ignore_unavailable).toBe(true);
  });

  it('reports data: true for the requested agent when the search reports a hit', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    esClient.search.mockReturnValueOnce({ hits: { total: { value: 1 } } } as any);

    const result = await getIncomingDataByDataStreams({
      esClient,
      agentId: 'agent-1',
      dataStreamPattern: 'metrics-supabase.metrics.otel-production',
    });

    expect(result).toEqual({ items: [{ 'agent-1': { data: true } }], dataPreview: [] });
  });

  it('reports data: false for the requested agent when the search reports no hits', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    esClient.search.mockReturnValueOnce({ hits: { total: { value: 0 } } } as any);

    const result = await getIncomingDataByDataStreams({
      esClient,
      agentId: 'agent-1',
      dataStreamPattern: 'metrics-supabase.metrics.otel-production',
    });

    expect(result).toEqual({ items: [{ 'agent-1': { data: false } }], dataPreview: [] });
  });

  it('returnDataPreview controls _source and size, and dataPreview carries the hits through unchanged', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: true } as any);
    const previewHits = [{ _index: 'metrics-supabase.metrics.otel-production', _source: {} }];
    esClient.search.mockReturnValueOnce({
      hits: { total: { value: 1 }, hits: previewHits },
    } as any);

    const result = await getIncomingDataByDataStreams({
      esClient,
      agentId: 'agent-1',
      dataStreamPattern: 'metrics-supabase.metrics.otel-production',
      returnDataPreview: true,
    });

    const searchArgs = esClient.search.mock.calls[0][0] as any;
    expect(searchArgs._source).toBe(true);
    expect(searchArgs.size).toBeGreaterThan(0);
    expect(result.dataPreview).toEqual(previewHits);
  });

  it('surfaces missing read access the same way getIncomingDataByAgentsId does', async () => {
    const esClient = elasticsearchServiceMock.createClusterClient().asInternalUser;
    esClient.security.hasPrivileges.mockResolvedValue({ has_all_requested: false } as any);

    await expect(
      getIncomingDataByDataStreams({
        esClient,
        agentId: 'agent-1',
        dataStreamPattern: 'metrics-supabase.metrics.otel-production',
      })
    ).rejects.toMatchObject({
      message: expect.stringContaining('Unable to retrieve incoming data'),
    });
  });
});
