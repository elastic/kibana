/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { createLatencyEvaluator, createSpanLatencyEvaluator } from './latency';
import {
  createCachedTokensEvaluator,
  createInputTokensEvaluator,
  createOutputTokensEvaluator,
} from './tokens';

const VALID_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';

const ROOT = { name: 'root_count', type: 'long' };
const COLUMNS = [
  { name: 'cached_tokens', type: 'long' },
  { name: 'input_tokens', type: 'long' },
  ROOT,
];

describe('trace token and latency evaluators', () => {
  let mockEsClient: jest.Mocked<EsClient>;
  let mockLog: jest.Mocked<ToolingLog>;

  const evaluate = (create = createCachedTokensEvaluator) =>
    create({ traceEsClient: mockEsClient, log: mockLog }).evaluate({
      input: {},
      output: { traceId: VALID_TRACE_ID },
      expected: {},
      metadata: {},
    });

  const mockResponse = (values: Array<Array<number | null>>) =>
    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({ columns: COLUMNS, values });

  beforeEach(() => {
    jest.useFakeTimers();
    mockEsClient = { esql: { query: jest.fn() } } as any;
    mockLog = {
      error: jest.fn(),
      warning: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    } as any;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    { name: 'input_tokens', create: createInputTokensEvaluator },
    { name: 'output_tokens', create: createOutputTokensEvaluator },
  ])('sums $name once per span and retries positive partial totals', async ({ name, create }) => {
    const columns = [{ name, type: 'long' }, ROOT];
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns, values: [[42, 0]] })
      .mockResolvedValueOnce({ columns, values: [[55, 2]] });

    const result = evaluate(create);
    await jest.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toEqual({ score: 55 });
    const { query: esql } = query.mock.calls[0][0];
    expect(esql).toContain(`MAX(TO_LONG(attributes.gen_ai.usage.${name}))`);
    expect(esql).toContain('parent_span_id IS NULL BY span_id');
    expect(esql).toContain(`${name} = SUM(tokens)`);
  });

  it('retries missing input usage but accepts an explicit zero', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[null, null, 1]] })
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[null, 0, 1]] });

    const result = evaluate(createInputTokensEvaluator);
    await jest.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toEqual({ score: 0 });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('labels a child-only latency after exhausting retries', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockResolvedValue({
      columns: [{ name: 'latency_seconds', type: 'double' }, ROOT],
      values: [[0.04, 0]],
    });

    const result = evaluate(createLatencyEvaluator);
    await jest.advanceTimersByTimeAsync(100_000);
    await expect(result).resolves.toMatchObject({ score: 0.04, label: 'potentially_incomplete' });
    expect(query).toHaveBeenCalledTimes(6);
  });

  it('filters span durations without filtering out the trace root', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockResolvedValue({
      columns: [{ name: 'latency_seconds', type: 'double' }, ROOT],
      values: [[2, 1]],
    });

    await evaluate((options) => createSpanLatencyEvaluator({ ...options, spanName: 'chat' }));
    const { query: esql } = query.mock.calls[0][0];
    expect(esql).toContain('MAX(duration) WHERE name == "chat", root_count = COUNT(*)');
    expect(esql).toContain('BY span_id');
    expect(esql).toContain('SUM(span_duration)');
  });

  it('waits for a root before declaring cache usage unreported', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[null, 4000, 0]] })
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[50, 4000, 1]] });
    const result = evaluate();
    await jest.advanceTimersByTimeAsync(3000);
    await expect(result).resolves.toEqual({ score: 50 });
  });

  it('returns the summed cached tokens when the provider reports them', async () => {
    mockResponse([[120, 4000, 1]]);

    const result = await evaluate();

    expect(result.score).toBe(120);
    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('scores a reported cache miss as 0', async () => {
    mockResponse([[0, 4000, 1]]);

    const result = await evaluate();

    expect(result.score).toBe(0);
    expect(result.label).toBeUndefined();
    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
  });

  it('reports no score without retrying when the provider never reports cached tokens', async () => {
    mockResponse([[null, 4000, 1]]);

    const result = await evaluate();

    expect(result.score).toBeNull();
    expect(result.label).toBe('unavailable');
    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
    expect(mockLog.error).not.toHaveBeenCalled();
    expect(mockLog.warning).not.toHaveBeenCalled();
  });

  it('retries when the trace has no token data at all', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[null, null, 0]] })
      .mockResolvedValueOnce({ columns: COLUMNS, values: [[50, 4000, 1]] });

    const promise = evaluate();
    await jest.advanceTimersByTimeAsync(60_000);
    const result = await promise;

    expect(result.score).toBe(50);
    expect(query).toHaveBeenCalledTimes(2);
  });

  describe('when the cache_read column is missing from the mapping', () => {
    const unknownColumnError = () =>
      new Error(
        'verification_exception\n\tRoot causes:\n\t\tverification_exception: Found 1 problem\n' +
          'line 1:79: Unknown column [attributes.gen_ai.usage.cache_read.input_tokens], ' +
          'did you mean [attributes.gen_ai.usage.input_tokens]?'
      );

    const INPUT_ONLY_COLUMNS = [{ name: 'input_tokens', type: 'long' }, ROOT];

    it('reports no score once the probe shows the trace is otherwise complete', async () => {
      const query = mockEsClient.esql.query as jest.Mock;
      query
        .mockRejectedValueOnce(unknownColumnError())
        .mockResolvedValueOnce({ columns: INPUT_ONLY_COLUMNS, values: [[4000, 1]] });

      const result = await evaluate();

      expect(result.score).toBeNull();
      expect(result.label).toBe('unavailable');
      expect(query).toHaveBeenCalledTimes(2);
      expect(mockLog.error).not.toHaveBeenCalled();
      expect(mockLog.warning).not.toHaveBeenCalled();
    });

    it('retries instead when the probe shows the trace has not been indexed yet', async () => {
      const query = mockEsClient.esql.query as jest.Mock;
      query
        .mockRejectedValueOnce(unknownColumnError())
        .mockResolvedValueOnce({ columns: INPUT_ONLY_COLUMNS, values: [[null, 0]] })
        .mockResolvedValueOnce({ columns: COLUMNS, values: [[75, 4000, 1]] });

      const promise = evaluate();
      await jest.advanceTimersByTimeAsync(60_000);
      const result = await promise;

      expect(result.score).toBe(75);
      expect(query).toHaveBeenCalledTimes(3);
    });

    it.each([4000, null])(
      'labels rootless probes with %s input tokens incomplete',
      async (input) => {
        const query = mockEsClient.esql.query as jest.Mock;
        query.mockImplementation(({ query: esql }) =>
          esql.includes('cache_read')
            ? Promise.reject(unknownColumnError())
            : Promise.resolve({ columns: INPUT_ONLY_COLUMNS, values: [[input, 0]] })
        );

        const result = evaluate();
        await jest.advanceTimersByTimeAsync(100_000);
        await expect(result).resolves.toMatchObject({
          score: null,
          label: 'potentially_incomplete',
        });
        expect(query).toHaveBeenCalledTimes(12);
      }
    );

    it('keeps an unknown column that is not cache_read a hard failure', async () => {
      const query = mockEsClient.esql.query as jest.Mock;
      query.mockRejectedValue(new Error('verification_exception: Unknown column [typo_column]'));

      const promise = evaluate();
      await jest.advanceTimersByTimeAsync(300_000);
      const result = await promise;

      expect(result.label).toBe('error');
      // Only the main query runs; the probe is never reached for an unrelated column.
      expect(query).toHaveBeenCalledTimes(6);
      expect(mockLog.error).toHaveBeenCalled();
    });
  });
});
