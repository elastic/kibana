/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { TokenBudgetService, getUtcDayWindow } from './token_budget_service';

const sumResponse = (value: number) =>
  ({ aggregations: { used_tokens: { value } } }) as unknown as Awaited<
    ReturnType<ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>['search']>
  >;

describe('getUtcDayWindow', () => {
  it('returns the UTC day containing the date', () => {
    expect(getUtcDayWindow(new Date('2026-12-08T21:30:00-07:00'))).toEqual({
      start: '2026-12-09T00:00:00.000Z',
      end: '2026-12-10T00:00:00.000Z',
    });
  });
});

describe('TokenBudgetService', () => {
  let now: Date;
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let service: TokenBudgetService;

  beforeEach(() => {
    now = new Date('2026-12-08T12:00:00.000Z');
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    service = new TokenBudgetService({ cacheTtlMs: 30_000, now: () => now });
    service.setEsClient(esClient);
  });

  it('sums today’s usage of the space for the budget key', async () => {
    esClient.search.mockResolvedValue(sumResponse(900));

    const status = await service.getStatus({
      spaceId: 'security',
      budgetKey: 'alertzero_parent',
      limit: 1000,
    });

    expect(status).toEqual({
      spaceId: 'security',
      budgetKey: 'alertzero_parent',
      limit: 1000,
      used: 900,
      resetsAt: '2026-12-09T00:00:00.000Z',
      exceeded: false,
    });
    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: '.kibana-inference-token-usage',
        ignore_unavailable: true,
        query: {
          bool: {
            filter: [
              { term: { 'inference.space_id': 'security' } },
              { range: { '@timestamp': { gte: '2026-12-08T00:00:00.000Z' } } },
              {
                bool: {
                  should: [
                    { term: { 'inference.parent_feature_id': 'alertzero_parent' } },
                    { term: { 'inference.feature_id': 'alertzero_parent' } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
      })
    );
  });

  it('reports a budget as exceeded once usage reaches the limit', async () => {
    esClient.search.mockResolvedValue(sumResponse(1000));

    const status = await service.getStatus({ spaceId: 'default', budgetKey: 'a', limit: 1000 });

    expect(status.exceeded).toBe(true);
  });

  it('treats a missing data stream as no usage', async () => {
    esClient.search.mockResolvedValue({} as Awaited<ReturnType<typeof esClient.search>>);

    const status = await service.getStatus({ spaceId: 'default', budgetKey: 'a', limit: 1 });

    expect(status.used).toBe(0);
  });

  it('caches usage until the cache entry expires', async () => {
    esClient.search.mockResolvedValueOnce(sumResponse(10)).mockResolvedValueOnce(sumResponse(20));
    const options = { spaceId: 'default', budgetKey: 'a', limit: 100 };

    expect((await service.getStatus(options)).used).toBe(10);
    now = new Date(now.getTime() + 29_000);
    expect((await service.getStatus(options)).used).toBe(10);
    now = new Date(now.getTime() + 2_000);
    expect((await service.getStatus(options)).used).toBe(20);
    expect(esClient.search).toHaveBeenCalledTimes(2);
  });

  it('caches usage per space and budget key', async () => {
    esClient.search.mockResolvedValue(sumResponse(1));

    await service.getStatus({ spaceId: 'default', budgetKey: 'a', limit: 100 });
    await service.getStatus({ spaceId: 'other', budgetKey: 'a', limit: 100 });
    await service.getStatus({ spaceId: 'default', budgetKey: 'b', limit: 100 });

    expect(esClient.search).toHaveBeenCalledTimes(3);
  });

  it('does not cache a failed query', async () => {
    esClient.search.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(sumResponse(5));
    const options = { spaceId: 'default', budgetKey: 'a', limit: 100 };

    await expect(service.getStatus(options)).rejects.toThrow('boom');
    expect((await service.getStatus(options)).used).toBe(5);
  });

  describe('recordUsage', () => {
    const usageDocument = ({
      spaceId = 'default',
      featureId = 'alertzero_alert_triage',
      parentFeatureId = 'alertzero_parent',
      timestamp = '2026-12-08T12:00:05.000Z',
      totalTokens = 250,
    }: {
      spaceId?: string;
      featureId?: string;
      parentFeatureId?: string;
      timestamp?: string;
      totalTokens?: number;
    } = {}) => ({
      '@timestamp': timestamp,
      token_usage: { prompt_tokens: totalTokens, completion_tokens: 0, total_tokens: totalTokens },
      model: {},
      inference: {
        connector_id: 'connector',
        space_id: spaceId,
        feature_id: featureId,
        parent_feature_id: parentFeatureId,
      },
    });

    it('adds usage recorded on this node to the cached totals right away', async () => {
      esClient.search.mockResolvedValue(sumResponse(900));
      const parent = { spaceId: 'default', budgetKey: 'alertzero_parent', limit: 1000 };
      const feature = { spaceId: 'default', budgetKey: 'alertzero_alert_triage', limit: 1000 };
      await service.getStatus(parent);
      await service.getStatus(feature);

      service.recordUsage(usageDocument());

      expect(await service.getStatus(parent)).toEqual(
        expect.objectContaining({ used: 1150, exceeded: true })
      );
      expect((await service.getStatus(feature)).used).toBe(1150);
      expect(esClient.search).toHaveBeenCalledTimes(2);
    });

    it('ignores usage of another space, feature or day', async () => {
      esClient.search.mockResolvedValue(sumResponse(100));
      const options = { spaceId: 'default', budgetKey: 'alertzero_parent', limit: 1000 };
      await service.getStatus(options);

      service.recordUsage(usageDocument({ spaceId: 'other' }));
      service.recordUsage(usageDocument({ featureId: 'agent_builder', parentFeatureId: 'x' }));
      service.recordUsage(usageDocument({ timestamp: '2026-12-07T23:59:59.000Z' }));

      expect((await service.getStatus(options)).used).toBe(100);
    });
  });

  it('starts a new count at UTC midnight', async () => {
    esClient.search.mockResolvedValueOnce(sumResponse(100)).mockResolvedValueOnce(sumResponse(0));
    const options = { spaceId: 'default', budgetKey: 'a', limit: 100 };

    expect((await service.getStatus(options)).exceeded).toBe(true);
    now = new Date('2026-12-09T00:00:01.000Z');
    expect((await service.getStatus(options)).exceeded).toBe(false);
  });
});
