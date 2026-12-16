/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  EIS_MODEL_PRICES,
  estimateCostUsd,
  getModelPrice,
  getPriceTableVersion,
  getTokenRates,
  PRICE_SNAPSHOT_DATE,
  type EisModelPrices,
} from '@kbn/eis-model-pricing';
import { createEstimatedCostEvaluatorDef } from './estimated_cost';

const traceId = '0af7651916cd43dd8448eb211c80319c';
const log = loggingSystemMock.createLogger();
const round = {
  input: { message: '' },
  response: { message: '' },
  steps: [],
};

// Tests price with the bundled snapshot so they never reach the live catalog.
const SNAPSHOT_PRICES: EisModelPrices = {
  source: 'snapshot',
  prices: EIS_MODEL_PRICES,
  version: getPriceTableVersion(EIS_MODEL_PRICES),
  snapshotDate: PRICE_SNAPSHOT_DATE,
  error: 'offline in tests',
};
const estimatedCostEvaluatorDef = createEstimatedCostEvaluatorDef({
  loadPrices: async () => SNAPSHOT_PRICES,
});

describe('estimated_cost_usd', () => {
  const SOL = 'openai-gpt-5.6-sol';
  const CACHE_READ_FIELD = 'attributes.gen_ai.usage.cache_read.input_tokens';
  const columns = [
    { name: 'input_tokens', type: 'long' },
    { name: 'cached_tokens', type: 'long' },
    { name: 'output_tokens', type: 'long' },
    { name: 'trace_ids', type: 'keyword' },
    { name: 'model', type: 'keyword' },
    { name: 'prompt_tier', type: 'integer' },
  ];

  const USAGE_FIELDS = [
    'attributes.gen_ai.usage.input_tokens',
    'attributes.gen_ai.usage.output_tokens',
    'attributes.gen_ai.request.model',
    'attributes.gen_ai.response.model',
  ];

  const createEsqlClient = (
    values: Array<Array<number | string | null>>,
    mappedFields: string[] = [...USAGE_FIELDS, CACHE_READ_FIELD]
  ) => {
    const queryMock = jest.fn().mockResolvedValue({ columns, values });
    const fieldCapsMock = jest.fn().mockResolvedValue({
      indices: [],
      fields: Object.fromEntries(mappedFields.map((field) => [field, {}])),
    });
    const searchMock = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    const esClient = {
      esql: { query: queryMock },
      fieldCaps: fieldCapsMock,
      search: searchMock,
    } as unknown as ElasticsearchClient;

    return { esClient, queryMock, searchMock };
  };

  it('prices the token usage of the trace and records the price source', async () => {
    const usage = {
      inputTokens: 1_000_000,
      cachedTokens: 600_000,
      cacheWriteTokens: 0,
      outputTokens: 100_000,
    };
    const price = getModelPrice(SOL, EIS_MODEL_PRICES);
    if (!price) {
      throw new Error(`The snapshot has no price for ${SOL}`);
    }
    const { esClient, queryMock } = createEsqlClient([
      [usage.inputTokens, usage.cachedTokens, usage.outputTokens, traceId, SOL, 0],
    ]);

    const { scores } = await estimatedCostEvaluatorDef.evaluate({
      trace: { traceId, esClient },
      round,
      log,
    });

    expect(scores).toEqual([
      expect.objectContaining({
        name: 'estimated_cost_usd',
        explanation: expect.stringContaining('600000 cached, cache writes not reported'),
        metadata: expect.objectContaining({
          priceSource: 'snapshot',
          priceTableVersion: SNAPSHOT_PRICES.version,
          priceTableDate: PRICE_SNAPSHOT_DATE,
        }),
      }),
    ]);
    expect(scores[0].score).toBeCloseTo(estimateCostUsd(usage, getTokenRates(price, 0)));
    expect(scores[0].label).toBeUndefined();
    const [[{ query }]] = queryMock.mock.calls;
    expect(query).toContain(`trace.id == "${traceId}"`);
    expect(query).not.toContain('cache_write');
  });

  it('leaves the trace unscored when a model has no price', async () => {
    const { esClient } = createEsqlClient([
      [1_000_000, 0, 0, traceId, SOL, 0],
      [5_000, 0, 500, traceId, 'acme-unreleased-model', 0],
    ]);

    await expect(
      estimatedCostEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).resolves.toEqual({
      scores: [
        expect.objectContaining({
          name: 'estimated_cost_usd',
          label: 'unavailable',
          explanation: expect.stringContaining(
            'Could not price acme-unreleased-model (no EIS list price)'
          ),
        }),
      ],
    });
  });

  it('returns unavailable when no span reports token usage', async () => {
    const { esClient } = createEsqlClient([]);

    await expect(
      estimatedCostEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).resolves.toEqual({
      scores: [
        {
          name: 'estimated_cost_usd',
          label: 'unavailable',
          explanation: `Trace ${traceId} has no spans that report token usage`,
        },
      ],
    });
  });

  it('leaves the score out when the trace is unpriced', async () => {
    const { esClient } = createEsqlClient([[5_000, 0, 500, traceId, 'acme-unreleased-model', 0]]);

    const { scores } = await estimatedCostEvaluatorDef.evaluate({
      trace: { traceId, esClient },
      round,
      log,
    });

    expect(scores[0]).not.toHaveProperty('score');
  });

  it('queries without cache columns when the cluster maps none', async () => {
    const { esClient, queryMock } = createEsqlClient(
      [[1_000_000, null, 0, traceId, SOL, 0]],
      USAGE_FIELDS
    );

    const { scores } = await estimatedCostEvaluatorDef.evaluate({
      trace: { traceId, esClient },
      round,
      log,
    });

    const [[{ query }]] = queryMock.mock.calls;
    expect(query).not.toContain('cache_');
    expect(scores[0].explanation).toContain('cache reads not reported');
  });

  it('returns unavailable without querying when a usage field is unmapped', async () => {
    const { esClient, queryMock } = createEsqlClient(
      [],
      USAGE_FIELDS.filter((field) => field !== 'attributes.gen_ai.response.model')
    );

    await expect(
      estimatedCostEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).resolves.toEqual({
      scores: [
        {
          name: 'estimated_cost_usd',
          label: 'unavailable',
          explanation:
            'No traces index maps attributes.gen_ai.response.model, so token usage cannot be read',
        },
      ],
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('throws rather than scoring a partial response', async () => {
    const { esClient, queryMock } = createEsqlClient([]);
    queryMock.mockResolvedValue({
      columns,
      values: [[1_000_000, 0, 0, traceId, SOL, 0]],
      is_partial: true,
    });

    await expect(
      estimatedCostEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).rejects.toThrow(`The cost query for trace ${traceId} returned partial results`);
  });

  it('lets a failed query surface as an error', async () => {
    const { esClient, queryMock } = createEsqlClient([]);
    queryMock.mockRejectedValue(new Error('verification_exception: Unknown column'));

    await expect(
      estimatedCostEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).rejects.toThrow('verification_exception: Unknown column');
  });

  it('returns unavailable without querying when the trace has no root span yet', async () => {
    const { esClient, queryMock, searchMock } = createEsqlClient([
      [1_000_000, 0, 0, traceId, SOL, 0],
    ]);

    await expect(
      estimatedCostEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        traceReadiness: 'best_effort',
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [
        {
          name: 'estimated_cost_usd',
          label: 'unavailable',
          explanation: `Trace ${traceId} did not finish indexing in time, so its cost may be incomplete`,
        },
      ],
    });
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: expect.objectContaining({
            must_not: [{ exists: { field: 'parent_span_id' } }],
          }),
        },
      })
    );
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('prices a best-effort trace that has its root span, such as one with no response text', async () => {
    const { esClient, searchMock } = createEsqlClient([[1_000_000, 0, 0, traceId, SOL, 0]]);
    searchMock.mockResolvedValue({
      hits: { hits: [{ _id: 'root', _index: 'traces', _source: { '@timestamp': 'now' } }] },
    });

    const { scores } = await estimatedCostEvaluatorDef.evaluate({
      trace: { traceId, esClient },
      traceReadiness: 'best_effort',
      round,
      log,
    });

    expect(scores[0].label).toBeUndefined();
    expect(scores[0].score).toBeGreaterThan(0);
  });

  it('does not look for the root span when the trace is complete', async () => {
    const { esClient, searchMock } = createEsqlClient([[1_000_000, 0, 0, traceId, SOL, 0]]);

    await estimatedCostEvaluatorDef.evaluate({
      trace: { traceId, esClient },
      traceReadiness: 'complete',
      round,
      log,
    });

    expect(searchMock).not.toHaveBeenCalled();
  });

  it('prices with the live catalog when the loader returns it', async () => {
    const catalog: EisModelPrices = {
      source: 'catalog',
      prices: { 'acme-model-1-0': { input: 10, cachedInput: 1, cacheWrite: null, output: 20 } },
      version: 'catalog-version',
      fetchedAt: '2026-12-16T00:00:00.000Z',
    };
    const loadPrices = jest.fn().mockResolvedValue(catalog);
    const { esClient } = createEsqlClient([[1_000_000, 0, 100_000, traceId, 'acme-model-1.0', 0]]);

    const { scores } = await createEstimatedCostEvaluatorDef({ loadPrices }).evaluate({
      trace: { traceId, esClient },
      round,
      log,
    });

    // $10 per 1M input tokens + 100k output tokens at $20 per 1M
    expect(scores[0].score).toBeCloseTo(12);
    expect(scores[0].metadata).toEqual(
      expect.objectContaining({
        priceSource: 'catalog',
        priceTableVersion: 'catalog-version',
        priceTableDate: '2026-12-16T00:00:00.000Z',
      })
    );
    expect(loadPrices).toHaveBeenCalledWith(log);
  });

  it('refuses in-memory evidence, which has no trace to price', async () => {
    await expect(estimatedCostEvaluatorDef.evaluate({ round, log })).rejects.toThrow(
      'reads its metric from the trace'
    );
  });
});
