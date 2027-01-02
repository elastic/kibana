/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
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
        roots: { doc_count: 1 },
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
          roots: { filter: { bool: { must_not: [{ exists: { field: 'parent_span_id' } }] } } },
          total_duration_ns: {
            max: { field: 'duration' },
          },
        },
      })
    );
  });

  it('marks changing evidence as incomplete even with a root', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: { roots: { doc_count: 1 }, total_duration_ns: { value: 1_000_000_000 } },
    });
    await expect(
      latencyEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        traceReadiness: 'best_effort',
        traceShortfall: 'unstable',
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'latency', score: 1, label: 'potentially_incomplete' }],
    });
  });

  it('keeps child latency labelled after the readiness wait exhausted its root retries', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockResolvedValue({
      hits: { hits: [] },
      aggregations: {
        roots: { doc_count: 0 },
        total_duration_ns: { value: 40_000_000 },
      },
    });

    await expect(
      latencyEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        traceReadiness: 'best_effort',
        traceShortfall: 'no_root_span',
        round,
        log,
      })
    ).resolves.toEqual({
      scores: [{ name: 'latency', score: 0.04, label: 'potentially_incomplete' }],
    });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  const page = (value: number | null, roots: number, after?: string) => ({
    hits: { hits: [] },
    aggregations: {
      roots: { doc_count: roots },
      spans: {
        buckets: [{ doc_count: 2, tokens: { value } }],
        after_key: after ? { span: after } : undefined,
      },
    },
  });

  it.each([inputTokensEvaluatorDef, outputTokensEvaluatorDef])(
    'sums one maximum per span across pages for $name',
    async ({ name, evaluate }) => {
      const { esClient, searchMock } = createEsClient();
      searchMock.mockResolvedValueOnce(page(123, 2, 'a')).mockResolvedValueOnce(page(45, 2));

      await expect(evaluate({ trace: { traceId, esClient }, round, log })).resolves.toEqual({
        scores: [{ name, score: 168 }],
      });
      const measured = { exists: { field: `attributes.gen_ai.usage.${name}` } };
      expect(searchMock.mock.calls[0][0].query.bool.filter).toContainEqual({
        bool: {
          should: [measured, { bool: { must_not: [{ exists: { field: 'parent_span_id' } }] } }],
        },
      });
      expect(searchMock.mock.calls[1][0].query).toEqual(searchMock.mock.calls[0][0].query);
      expect(searchMock.mock.calls[1][0].aggs).not.toHaveProperty('roots');
      expect(searchMock.mock.calls[1][0].aggs.spans).toMatchObject({
        composite: {
          sources: [{ span: { terms: { field: 'span_id' } } }],
          after: { span: 'a' },
        },
        aggs: { tokens: { max: { field: `attributes.gen_ai.usage.${name}` } } },
      });
    }
  );

  it('restarts a paginated sum when another span is indexed behind the cursor', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      const resultPage = (value: number, total: number, after?: string) => ({
        ...page(value, 1, after),
        hits: { hits: [], total },
      });
      searchMock
        .mockResolvedValueOnce(resultPage(3, 4, 'b'))
        .mockResolvedValueOnce(resultPage(4, 6))
        .mockResolvedValueOnce(resultPage(12, 2, 'c'));
      const result = inputTokensEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ scores: [{ name: 'input_tokens', score: 12 }] });
      expect(searchMock).toHaveBeenCalledTimes(3);
      expect(searchMock.mock.calls[2][0].aggs.spans.composite.after).toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries a root without token usage and accepts a measured zero', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock.mockResolvedValueOnce(page(null, 1)).mockResolvedValueOnce(page(0, 1));
      const result = inputTokensEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ scores: [{ name: 'input_tokens', score: 0 }] });
      expect(searchMock).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('restarts the token sum when a later page has shard failures', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock
        .mockResolvedValueOnce(page(12, 1, 'a'))
        .mockResolvedValueOnce({ ...page(15, 1), _shards: { failed: 1 } })
        .mockResolvedValueOnce(page(30, 1));
      const result = outputTokensEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ scores: [{ name: 'output_tokens', score: 30 }] });
      expect(searchMock).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('rejects timed-out latency after exhausting retries', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock.mockResolvedValue({
        timed_out: true,
        hits: { hits: [] },
        aggregations: { roots: { doc_count: 1 }, total_duration_ns: { value: 40_000_000 } },
      });
      const result = latencyEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log });
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(result).resolves.toEqual({
        scores: [{ name: 'latency', label: 'unavailable' }],
      });
      expect(searchMock).toHaveBeenCalledTimes(6);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([429, 503])('retries transient search status %i', async (statusCode) => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock
        .mockRejectedValueOnce(Object.assign(new Error(), { statusCode }))
        .mockResolvedValueOnce(page(12, 1));
      const result = inputTokensEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ scores: [{ name: 'input_tokens', score: 12 }] });
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not retry forbidden searches', async () => {
    const { esClient, searchMock } = createEsClient();
    searchMock.mockRejectedValue(Object.assign(new Error(), { statusCode: 403 }));
    await expect(
      inputTokensEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log })
    ).resolves.toEqual({ scores: [{ name: 'input_tokens', label: 'unavailable' }] });
    expect(searchMock).toHaveBeenCalledTimes(1);
  });

  it('reads tokens again when the root arrives late', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock.mockResolvedValueOnce(page(12, 0)).mockResolvedValueOnce(page(30, 1));
      const result = inputTokensEvaluatorDef.evaluate({ trace: { traceId, esClient }, round, log });
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toEqual({ scores: [{ name: 'input_tokens', score: 30 }] });
    } finally {
      jest.useRealTimers();
    }
  });

  it('labels a rootless trace after retries', async () => {
    jest.useFakeTimers();
    try {
      const { esClient, searchMock } = createEsClient();
      searchMock.mockResolvedValue(page(12, 0));
      const result = outputTokensEvaluatorDef.evaluate({
        trace: { traceId, esClient },
        round,
        log,
      });
      await jest.advanceTimersByTimeAsync(30_000);
      await expect(result).resolves.toEqual({
        scores: [{ name: 'output_tokens', score: 12, label: 'potentially_incomplete' }],
      });
      expect(searchMock).toHaveBeenCalledTimes(6);
    } finally {
      jest.useRealTimers();
    }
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
});
