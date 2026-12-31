/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTraceBasedEvaluator, type TraceBasedEvaluatorConfig } from './factory';
import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';

const VALID_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';

const evaluateWith = (evaluator: ReturnType<typeof createTraceBasedEvaluator>, traceId: string) =>
  evaluator.evaluate({ input: {}, output: { traceId }, expected: {}, metadata: {} });

describe('createTraceBasedEvaluator', () => {
  let mockEsClient: jest.Mocked<EsClient>;
  let mockLog: jest.Mocked<ToolingLog>;
  let mockConfig: TraceBasedEvaluatorConfig;
  let exhaustRetries: () => Promise<void>;

  beforeEach(() => {
    jest.useFakeTimers();
    const mockQuery = jest.fn();
    mockEsClient = {
      esql: {
        query: mockQuery,
      },
    } as any;

    mockLog = {
      error: jest.fn(),
      warning: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    } as any;

    // Longer than the factory's full 62s backoff, so the retry budget is always drained.
    exhaustRetries = () => jest.advanceTimersByTimeAsync(300_000);

    mockConfig = {
      name: 'Test Evaluator',
      direction: 'maximize',
      buildQuery: (traceId: string) => `FROM traces-* | WHERE trace.id == "${traceId}"`,
      extractResult: (response) => response.values[0][0] as number | null,
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should construct valid ES|QL query with sanitized trace ID', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
      columns: [{ name: 'result', type: 'number' }],
      values: [[42]],
    } as any);

    await evaluateWith(evaluator, VALID_TRACE_ID);

    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledWith({
      query: `FROM traces-* | WHERE trace.id == "${VALID_TRACE_ID}"`,
    });
  });

  it('should parse ES|QL response and return score', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
      columns: [{ name: 'result', type: 'number' }],
      values: [[100]],
    } as any);

    const result = await evaluateWith(evaluator, '1234567890abcdef1234567890abcdef');

    expect(result.score).toBe(100);
  });

  it('should return an unscored result without retrying when the metric is not reported', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: { ...mockConfig, isNotReported: () => true },
    });

    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
      columns: [{ name: 'result', type: 'number' }],
      values: [[null]],
    } as any);

    const result = await evaluateWith(evaluator, VALID_TRACE_ID);

    expect(result.score).toBeNull();
    expect(result.label).toBe('unavailable');
    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledTimes(1);
    expect(mockLog.error).not.toHaveBeenCalled();
    expect(mockLog.warning).not.toHaveBeenCalled();
  });

  it('should still retry when the metric is reported but the value looks incomplete', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: { ...mockConfig, isNotReported: () => false },
    });

    (mockEsClient.esql.query as jest.Mock)
      .mockResolvedValueOnce({ columns: [{ name: 'result', type: 'number' }], values: [[null]] })
      .mockResolvedValueOnce({ columns: [{ name: 'result', type: 'number' }], values: [[7]] });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    const result = await promise;

    expect(result.score).toBe(7);
    expect(mockEsClient.esql.query as jest.Mock).toHaveBeenCalledTimes(2);
  });

  it('passes every reported trace to buildQuery, the main trace last', async () => {
    const buildQuery = jest.fn(() => 'FROM traces-*');
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: { ...mockConfig, buildQuery },
    });
    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
      columns: [{ name: 'result', type: 'number' }],
      values: [[1]],
    });
    const firstRound = 'abcdef1234567890abcdef1234567890';

    await evaluator.evaluate({
      input: {},
      output: { traceId: VALID_TRACE_ID, traceIds: [firstRound, VALID_TRACE_ID] },
      expected: {},
      metadata: {},
    });

    expect(buildQuery).toHaveBeenCalledWith(VALID_TRACE_ID, [firstRound, VALID_TRACE_ID]);
  });

  it('leaves out invalid extra trace ids with a warning, keeping the main trace', async () => {
    const buildQuery = jest.fn(() => 'FROM traces-*');
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: { ...mockConfig, buildQuery },
    });
    (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
      columns: [{ name: 'result', type: 'number' }],
      values: [[1]],
    });

    const result = await evaluator.evaluate({
      input: {},
      output: { traceId: VALID_TRACE_ID, traceIds: ['not-a-trace', VALID_TRACE_ID] },
      expected: {},
      metadata: {},
    });

    expect(result.score).toBe(1);
    expect(buildQuery).toHaveBeenCalledWith(VALID_TRACE_ID, [VALID_TRACE_ID]);
    expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('not-a-trace'));
  });

  it('rejects the run when the main trace id is invalid, whatever the extra ids', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const result = await evaluator.evaluate({
      input: {},
      output: { traceId: 'not-a-trace', traceIds: [VALID_TRACE_ID] },
      expected: {},
      metadata: {},
    });

    expect(result.label).toBe('error');
    expect(mockEsClient.esql.query as jest.Mock).not.toHaveBeenCalled();
  });

  it('gives isResultValid the response and the requested trace ids', async () => {
    const response = { columns: [{ name: 'result', type: 'number' }], values: [[3]] };
    (mockEsClient.esql.query as jest.Mock).mockResolvedValue(response);
    const isResultValid = jest.fn(() => true);
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: { ...mockConfig, isResultValid },
    });

    await evaluateWith(evaluator, VALID_TRACE_ID);

    expect(isResultValid).toHaveBeenCalledWith(3, { response, traceIds: [VALID_TRACE_ID] });
  });

  it('should return error for invalid trace ID', async () => {
    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const result = await evaluateWith(evaluator, 'invalid-trace-id');

    expect(result.label).toBe('error');
    expect(result.explanation).toBe('Invalid traceId');
  });

  it('should retry when extractResult returns null (default validation)', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns: [{ name: 'r', type: 'number' }], values: [[null]] })
      .mockResolvedValueOnce({ columns: [{ name: 'r', type: 'number' }], values: [[42]] });

    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    const result = await promise;

    expect(result.score).toBe(42);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('should retry when custom isResultValid returns false', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query
      .mockResolvedValueOnce({ columns: [{ name: 'r', type: 'number' }], values: [[0]] })
      .mockResolvedValueOnce({ columns: [{ name: 'r', type: 'number' }], values: [[150]] });

    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: {
        ...mockConfig,
        isResultValid: (result) => result !== null && result > 0,
      },
    });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    const result = await promise;

    expect(result.score).toBe(150);
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('should return potentially_incomplete when retries exhaust with an incomplete result', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockResolvedValue({
      columns: [{ name: 'r', type: 'number' }],
      values: [[null]],
    });

    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    const result = await promise;

    expect(result.score).toBeNull();
    expect(result.label).toBe('potentially_incomplete');
    expect(result.metadata).toEqual({ incomplete: true });
  });

  it('should not log an error when a usable result is still returned', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockResolvedValue({
      columns: [{ name: 'r', type: 'number' }],
      values: [[null]],
    });

    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    await promise;

    expect(mockLog.error).not.toHaveBeenCalled();
    expect(mockLog.warning).toHaveBeenCalledWith(
      expect.stringContaining('returning potentially incomplete result')
    );
  });

  it('should return error when retries exhaust with no data at all', async () => {
    const query = mockEsClient.esql.query as jest.Mock;
    query.mockResolvedValue({
      columns: [{ name: 'r', type: 'number' }],
      values: [],
    });

    const evaluator = createTraceBasedEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      config: mockConfig,
    });

    const promise = evaluateWith(evaluator, VALID_TRACE_ID);
    await exhaustRetries();
    const result = await promise;

    expect(result.label).toBe('error');
    expect(result.explanation).toContain('Failed to retrieve Test Evaluator');
  });

  describe('multi-turn', () => {
    const SECOND_TRACE_ID = '1bf7651916cd43dd8448eb211c80319d';

    it('defaults to summing over turns', () => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: mockConfig,
      });
      expect(evaluator.defaultScope).toBe('summed');
    });

    it('adds up the traces of a turn resumed after a prompt', async () => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: mockConfig,
      });
      (mockEsClient.esql.query as jest.Mock).mockImplementation(async ({ query }) => ({
        columns: [{ name: 'result', type: 'number' }],
        values: [[query.includes(VALID_TRACE_ID) ? 30 : 12]],
      }));

      const result = await evaluator.evaluate({
        input: {},
        output: {
          traceId: SECOND_TRACE_ID,
          traceIds: [VALID_TRACE_ID, SECOND_TRACE_ID],
          multiTurn: true,
        },
        expected: {},
        metadata: {},
      });

      expect(result).toEqual({
        score: 42,
        metadata: {
          traces: [
            { trace_id: VALID_TRACE_ID, score: 30 },
            { trace_id: SECOND_TRACE_ID, score: 12 },
          ],
        },
      });
    });

    it('reads only the main trace of a single-turn task that reports several', async () => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: mockConfig,
      });
      (mockEsClient.esql.query as jest.Mock).mockImplementation(async ({ query }) => ({
        columns: [{ name: 'result', type: 'number' }],
        values: [[query.includes(VALID_TRACE_ID) ? 30 : 12]],
      }));

      const result = await evaluator.evaluate({
        input: {},
        output: { traceId: SECOND_TRACE_ID, traceIds: [VALID_TRACE_ID, SECOND_TRACE_ID] },
        expected: {},
        metadata: {},
      });

      expect(result.score).toBe(12);
      expect(mockEsClient.esql.query).toHaveBeenCalledTimes(1);
    });

    it('leaves summing to metrics that query every trace themselves', async () => {
      const buildQuery = jest.fn((_traceId: string, traceIds: readonly string[]) =>
        traceIds.join(',')
      );
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: { ...mockConfig, buildQuery, requiresEveryTrace: true },
      });
      (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
        columns: [{ name: 'result', type: 'number' }],
        values: [[42]],
      });

      const result = await evaluator.evaluate({
        input: {},
        output: {
          traceId: SECOND_TRACE_ID,
          traceIds: [VALID_TRACE_ID, SECOND_TRACE_ID],
          multiTurn: true,
        },
        expected: {},
        metadata: {},
      });

      expect(result.score).toBe(42);
      expect(buildQuery).toHaveBeenCalledTimes(1);
      expect(buildQuery).toHaveBeenCalledWith(SECOND_TRACE_ID, [VALID_TRACE_ID, SECOND_TRACE_ID]);
    });

    it.each([
      ['no sum over one trace', 'sum', [VALID_TRACE_ID], 1, null],
      ['no sum over several traces', 'sum', [VALID_TRACE_ID, SECOND_TRACE_ID], 1, null],
      ['a pass for a check that already passed', 'any', [VALID_TRACE_ID, SECOND_TRACE_ID], 1, 1],
      ['no score for a check that has not passed', 'any', [VALID_TRACE_ID], 0, null],
    ] as const)(
      'returns %s when a round reported no trace',
      async (_, combineTraces, traceIds, value, score) => {
        const evaluator = createTraceBasedEvaluator({
          traceEsClient: mockEsClient,
          log: mockLog,
          config: { ...mockConfig, combineTraces },
        });
        (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
          columns: [{ name: 'result', type: 'number' }],
          values: [[value]],
        });

        const result = await evaluator.evaluate({
          input: {},
          output: { traceIds, missingTraceRounds: 1, multiTurn: true },
          expected: {},
          metadata: {},
        });

        expect(result.score).toBe(score);
        if (score === null) {
          expect(result).toMatchObject({
            label: 'potentially_incomplete',
            metadata: { incomplete: true, missingTraceRounds: 1 },
          });
        }
      }
    );

    it('returns the first unscored trace instead of a partial sum', async () => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: mockConfig,
      });
      (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
        columns: [{ name: 'result', type: 'number' }],
        values: [[5]],
      });

      const result = await evaluator.evaluate({
        input: {},
        output: { traceIds: [VALID_TRACE_ID, 'not-a-trace'], multiTurn: true },
        expected: {},
        metadata: {},
      });

      expect(result).toMatchObject({ score: null, label: 'error' });
    });

    it.each([
      ['no score for a multi-turn output', { multiTurn: true }, null],
      ['the partial score for a single-turn output', {}, 0],
    ])('returns %s when its only trace stays incomplete', async (_, marker, score) => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: { ...mockConfig, isResultValid: (value) => value !== null && value > 0 },
      });
      (mockEsClient.esql.query as jest.Mock).mockResolvedValue({
        columns: [{ name: 'result', type: 'number' }],
        values: [[0]],
      });

      const evaluation = evaluator.evaluate({
        input: {},
        output: { traceIds: [VALID_TRACE_ID], ...marker },
        expected: {},
        metadata: {},
      });
      await jest.runAllTimersAsync();
      const result = await evaluation;

      expect(result).toMatchObject({
        score,
        label: 'potentially_incomplete',
        metadata: { incomplete: true },
      });
    });

    it.each([
      ['passes when one trace passes', [0, 1], 1],
      ['fails when no trace passes', [0, 0], 0],
      ['passes when one trace passes and another has no data', [null, 1], 1],
      ['has no score when no trace passes and one has no data', [0, null], null],
    ])('a 0/1 check over any trace %s', async (_, values, score) => {
      const evaluator = createTraceBasedEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        config: { ...mockConfig, defaultScope: 'conversation', combineTraces: 'any' },
      });
      (mockEsClient.esql.query as jest.Mock).mockImplementation(async ({ query }) => ({
        columns: [{ name: 'result', type: 'number' }],
        values: [[query.includes(VALID_TRACE_ID) ? values[0] : values[1]]],
      }));

      const evaluation = evaluator.evaluate({
        input: {},
        output: { traceIds: [VALID_TRACE_ID, SECOND_TRACE_ID], multiTurn: true },
        expected: {},
        metadata: {},
      });
      await jest.runAllTimersAsync();

      expect(evaluator.defaultScope).toBe('conversation');
      expect((await evaluation).score).toBe(score);
    });
  });
});
