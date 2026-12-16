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
} from '@kbn/eis-model-pricing';
import {
  estimatedCostEvaluatorDef,
  inputTokensEvaluatorDef,
  latencyEvaluatorDef,
  outputTokensEvaluatorDef,
  toolCallsEvaluatorDef,
} from '.';

describe('trace metrics evaluators', () => {
  const traceId = '0af7651916cd43dd8448eb211c80319c';
  const log = loggingSystemMock.createLogger();
  const round = {
    input: { message: '' },
    response: { message: '' },
    steps: [],
  };

  const createEsClient = () => {
    const searchMock = jest.fn();
    const esClient = {
      search: searchMock,
    } as unknown as ElasticsearchClient;

    return { esClient, searchMock };
  };

  it('returns latency in seconds from duration max aggregation', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        total_duration_ns: { value: 2_500_000_000 },
      },
    });

    await expect(
      latencyEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).resolves.toEqual({
      scores: [{ name: 'latency', score: 2.5 }],
    });
    expect(searchMock).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'traces-*',
        size: 0,
        aggs: {
          total_duration_ns: {
            max: { field: 'duration' },
          },
        },
      })
    );
  });

  it('returns input token sum from aggregation', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        input_tokens: { value: 123 },
      },
    });

    await expect(
      inputTokensEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'input_tokens', score: 123 }],
    });
  });

  it('returns output token sum from aggregation', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        output_tokens: { value: 456 },
      },
    });

    await expect(
      outputTokensEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'output_tokens', score: 456 }],
    });
  });

  it('returns distinct TOOL span count from the cardinality sub-aggregation', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        // 6 raw docs but 3 distinct span ids (spans are mirror-written to multiple
        // traces data streams); the evaluator must count distinct spans, not docs.
        tool_calls: { doc_count: 6, distinct_spans: { value: 3 } },
      },
    });

    await expect(
      toolCallsEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'tool_calls', score: 3 }],
    });
  });

  it('returns unavailable when a metric aggregation is missing', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {},
    });

    await expect(
      inputTokensEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'input_tokens', label: 'unavailable' }],
    });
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
      const esClient = {
        esql: { query: queryMock },
        fieldCaps: fieldCapsMock,
      } as unknown as ElasticsearchClient;

      return { esClient, queryMock };
    };

    it('prices the token usage of the trace with the bundled snapshot', async () => {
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
            priceTableVersion: getPriceTableVersion(EIS_MODEL_PRICES),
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

    it('returns unavailable without querying when the trace was not complete', async () => {
      const { esClient, queryMock } = createEsqlClient([[1_000_000, 0, 0, traceId, SOL, 0]]);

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
      expect(queryMock).not.toHaveBeenCalled();
    });

    it('refuses in-memory evidence, which has no trace to price', async () => {
      await expect(estimatedCostEvaluatorDef.evaluate({ round, log })).rejects.toThrow(
        'reads its metric from the trace'
      );
    });
  });
});
