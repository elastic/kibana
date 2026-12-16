/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import { createEstimatedCostEvaluator } from './cost';
import {
  EIS_MODEL_PRICES,
  estimateCostUsd,
  getModelPrice,
  getPriceTableVersion,
  getTokenRates,
  PRICE_SNAPSHOT_DATE,
  type EisModelPrices,
  type ModelPrice,
  type ModelPriceTable,
} from '@kbn/eis-model-pricing';

const VALID_TRACE_ID = '0af7651916cd43dd8448eb211c80319c';

// Tests price with the bundled snapshot so they never reach the live catalog.
const SNAPSHOT_PRICES: EisModelPrices = {
  source: 'snapshot',
  prices: EIS_MODEL_PRICES,
  version: getPriceTableVersion(EIS_MODEL_PRICES),
  snapshotDate: PRICE_SNAPSHOT_DATE,
  error: 'offline in tests',
};
const withSnapshotPrices = async () => SNAPSHOT_PRICES;

const COLUMNS = [
  { name: 'input_tokens', type: 'long' },
  { name: 'cached_tokens', type: 'long' },
  { name: 'cache_write_tokens', type: 'long' },
  { name: 'output_tokens', type: 'long' },
  { name: 'trace_ids', type: 'keyword' },
  { name: 'model', type: 'keyword' },
  { name: 'prompt_tier', type: 'integer' },
];

type Row = Array<number | string | string[] | null>;

interface ChatTokens {
  input: number;
  cached?: number;
  writes?: number;
  output?: number;
  tier?: number;
  traces?: string | string[];
}

// openai-gpt-5.6-sol: $7.5 input, $0.75 cached input, $9.375 cache write, $42 output per 1M
// tokens; $15 / $1.5 / $18.75 / $63 once a prompt exceeds 272k tokens.
const SOL = 'openai-gpt-5.6-sol';
// google-gemini-3.5-flash-lite: $0.45 input, $0.045 cached input, $3.5 output per 1M tokens.
const FLASH_LITE = 'google-gemini-3.5-flash-lite';

const chat = (
  model: string | null,
  { input, cached = 0, writes = 0, output = 0, tier = 0, traces = VALID_TRACE_ID }: ChatTokens
): Row => [input, cached, writes, output, traces, model, tier];

const CACHE_READ_FIELD = 'attributes.gen_ai.usage.cache_read.input_tokens';
const CACHE_WRITE_FIELD = 'attributes.gen_ai.usage.cache_write.input_tokens';

const withoutColumns = (names: string[], values: Row[]) => {
  const kept = COLUMNS.flatMap((column, index) => (names.includes(column.name) ? [] : [index]));
  return {
    columns: kept.map((index) => COLUMNS[index]),
    values: values.map((row) => kept.map((index) => row[index])),
  };
};

const priceOf = (model: string): ModelPrice => {
  const price = getModelPrice(model);
  if (!price) {
    throw new Error(`No price for ${model}`);
  }
  return price;
};

describe('createEstimatedCostEvaluator', () => {
  let mockEsClient: jest.Mocked<EsClient>;
  let mockLog: jest.Mocked<ToolingLog>;

  const evaluate = () =>
    createEstimatedCostEvaluator({
      traceEsClient: mockEsClient,
      log: mockLog,
      loadPrices: withSnapshotPrices,
    }).evaluate({
      input: {},
      output: { traceId: VALID_TRACE_ID },
      expected: {},
      metadata: {},
    });

  const queryMock = () => mockEsClient.esql.query as jest.Mock;
  const fieldCapsMock = () => mockEsClient.fieldCaps as jest.Mock;
  const mappedFields = (...fields: string[]) =>
    fieldCapsMock().mockResolvedValue({
      indices: [],
      fields: Object.fromEntries(fields.map((field) => [field, {}])),
    });

  const mockResponse = (values: Row[]) =>
    queryMock().mockResolvedValue({ columns: COLUMNS, values });

  beforeEach(() => {
    jest.useFakeTimers();
    mockEsClient = { esql: { query: jest.fn() }, fieldCaps: jest.fn() } as any;
    mappedFields(CACHE_READ_FIELD, CACHE_WRITE_FIELD);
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

  it('sums the priced usage of every model in the trace', async () => {
    mockResponse([
      chat(SOL, { input: 1_000_000, output: 100_000 }),
      chat(FLASH_LITE, { input: 1_000_000, output: 1_000_000 }),
    ]);

    const result = await evaluate();

    // SOL: 7.5 + 0.1 * 42 = 11.7, FLASH_LITE: 0.45 + 3.5 = 3.95
    expect(result.score).toBeCloseTo(15.65);
    expect(result.label).toBeUndefined();
    expect(result.explanation).toContain(SOL);
    expect(result.explanation).toContain(FLASH_LITE);
    expect(result.metadata?.models).toHaveLength(2);
    expect(queryMock()).toHaveBeenCalledTimes(1);
  });

  describe('on a multi-round task', () => {
    const firstRound = 'abcdef1234567890abcdef1234567890';
    const evaluateRounds = (traceIds: string[]) =>
      createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices: withSnapshotPrices,
      }).evaluate({
        input: {},
        output: { traceId: VALID_TRACE_ID, traceIds },
        expected: {},
        metadata: {},
      });

    it('prices every round', async () => {
      mockResponse([
        chat(SOL, { input: 1_000_000, output: 100_000, traces: [firstRound, VALID_TRACE_ID] }),
      ]);

      const result = await evaluateRounds([firstRound, VALID_TRACE_ID]);

      expect(result.score).toBeCloseTo(11.7);
      expect(result.label).toBeUndefined();
      expect(queryMock().mock.calls[0][0].query).toContain(
        `trace.id IN ("${firstRound}", "${VALID_TRACE_ID}")`
      );
    });

    it('retries until the last round is searchable instead of accepting a partial sum', async () => {
      queryMock()
        .mockResolvedValueOnce({
          columns: COLUMNS,
          values: [chat(SOL, { input: 1_000_000, traces: firstRound })],
        })
        .mockResolvedValueOnce({
          columns: COLUMNS,
          values: [
            chat(SOL, { input: 2_000_000, traces: [firstRound, VALID_TRACE_ID] }),
            chat(FLASH_LITE, { input: 1_000_000, traces: VALID_TRACE_ID }),
          ],
        });

      const promise = evaluateRounds([firstRound, VALID_TRACE_ID]);
      await jest.advanceTimersByTimeAsync(60_000);
      const result = await promise;

      expect(result.score).toBeCloseTo(15 + 0.45);
      expect(result.label).toBeUndefined();
      expect(queryMock()).toHaveBeenCalledTimes(2);
    });

    it('leaves the cost unscored when a round never shows up, keeping the partial sum', async () => {
      mockResponse([chat(SOL, { input: 1_000_000, traces: firstRound })]);

      const promise = evaluateRounds([firstRound, VALID_TRACE_ID]);
      await jest.advanceTimersByTimeAsync(300_000);
      const result = await promise;

      expect(result.score).toBeNull();
      expect(result.label).toBe('potentially_incomplete');
      expect(result.metadata).toMatchObject({ incomplete: true, partialScore: 7.5 });
    });

    it('leaves the cost unscored when a trace id is invalid, keeping the valid rounds', async () => {
      mockResponse([chat(SOL, { input: 1_000_000 })]);

      const result = await evaluateRounds(['not-a-trace-id', VALID_TRACE_ID]);

      expect(result.score).toBeNull();
      expect(result.label).toBe('potentially_incomplete');
      expect(result.metadata).toMatchObject({
        incomplete: true,
        partialScore: 7.5,
        invalidTraceIds: ['not-a-trace-id'],
      });
      expect(queryMock().mock.calls[0][0].query).toContain(`trace.id == "${VALID_TRACE_ID}"`);
      expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('not-a-trace-id'));
    });

    it('leaves the cost unscored when some rounds reported no trace', async () => {
      mockResponse([chat(SOL, { input: 1_000_000 })]);

      const result = await createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices: withSnapshotPrices,
      }).evaluate({
        input: {},
        output: { traceId: VALID_TRACE_ID, traceIds: [VALID_TRACE_ID], missingTraceRounds: 2 },
        expected: {},
        metadata: {},
      });

      expect(result.score).toBeNull();
      expect(result.explanation).toContain('leaves out 2 rounds that reported no trace');
      expect(result.metadata).toMatchObject({ partialScore: 7.5, missingTraceRounds: 2 });
    });

    it('leaves the cost unscored when the task stopped before saving every round', async () => {
      mockResponse([chat(SOL, { input: 1_000_000 })]);

      const result = await createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices: withSnapshotPrices,
      }).evaluate({
        input: {},
        output: { traceId: VALID_TRACE_ID, traceIds: [VALID_TRACE_ID], tracesIncomplete: true },
        expected: {},
        metadata: {},
      });

      expect(result.score).toBeNull();
      expect(result.explanation).toContain('rounds the task had not saved when it stopped');
      expect(result.metadata).toMatchObject({ partialScore: 7.5, tracesIncomplete: true });
    });

    it('retries a partial response instead of pricing it', async () => {
      queryMock()
        .mockResolvedValueOnce({
          columns: COLUMNS,
          values: [chat(SOL, { input: 1_000_000 })],
          is_partial: true,
        })
        .mockResolvedValueOnce({ columns: COLUMNS, values: [chat(SOL, { input: 2_000_000 })] });

      const promise = evaluate();
      await jest.advanceTimersByTimeAsync(60_000);
      const result = await promise;

      expect(result.score).toBeCloseTo(15);
      expect(queryMock()).toHaveBeenCalledTimes(2);
    });
  });

  describe('price table', () => {
    const catalogPrices: ModelPriceTable = {
      'openai-gpt-5-6-sol': {
        input: 10,
        cachedInput: null,
        cacheWrite: null,
        output: 50,
        effectiveFrom: '2026-12-14',
      },
    };
    const fromCatalog = async (): Promise<EisModelPrices> => ({
      source: 'catalog',
      prices: catalogPrices,
      version: getPriceTableVersion(catalogPrices),
      fetchedAt: '2026-12-15T10:00:00.000Z',
    });

    it('prices with the table it is given and records the rates and table it used', async () => {
      mockResponse([chat(SOL, { input: 1_000_000, output: 100_000 })]);

      const result = await createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices: fromCatalog,
      }).evaluate({ input: {}, output: { traceId: VALID_TRACE_ID }, expected: {}, metadata: {} });

      // 1M input at $10 + 100k output at $50, per 1M tokens.
      expect(result.score).toBeCloseTo(15);
      expect(result.explanation).toContain(
        '(at $10 input, $50 output per 1M tokens, prices since 2026-12-14)'
      );
      expect(result.metadata).toMatchObject({
        priceSource: 'catalog',
        priceTableVersion: getPriceTableVersion(catalogPrices),
        priceTableDate: '2026-12-15T10:00:00.000Z',
        models: [
          expect.objectContaining({
            rates: { input: 10, cachedInput: null, cacheWrite: null, output: 50 },
            priceEffectiveFrom: '2026-12-14',
          }),
        ],
      });
    });

    it('records the snapshot when the catalog could not be read', async () => {
      mockResponse([chat(SOL, { input: 1_000_000 })]);

      const result = await evaluate();

      expect(result.metadata).toMatchObject({
        priceSource: 'snapshot',
        priceTableVersion: SNAPSHOT_PRICES.version,
        priceTableDate: PRICE_SNAPSHOT_DATE,
      });
    });

    it('loads the table once per evaluator and prices every evaluation with it', async () => {
      mockResponse([chat(SOL, { input: 1_000_000 })]);
      const loadPrices = jest.fn(fromCatalog);
      const evaluator = createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices,
      });
      const run = () =>
        evaluator.evaluate({
          input: {},
          output: { traceId: VALID_TRACE_ID },
          expected: {},
          metadata: {},
        });

      const results = await Promise.all([run(), run()]);

      expect(loadPrices).toHaveBeenCalledTimes(1);
      expect(results.map(({ score }) => score)).toEqual([10, 10]);
    });

    it('leaves a model the table does not list unpriced', async () => {
      mockResponse([chat(FLASH_LITE, { input: 1_000 })]);

      const result = await createEstimatedCostEvaluator({
        traceEsClient: mockEsClient,
        log: mockLog,
        loadPrices: fromCatalog,
      }).evaluate({ input: {}, output: { traceId: VALID_TRACE_ID }, expected: {}, metadata: {} });

      expect(result.score).toBeNull();
      expect(result.explanation).toContain(`Could not price ${FLASH_LITE} (no EIS list price)`);
    });
  });

  it('prices cache reads at the cached input rate', async () => {
    mockResponse([chat(SOL, { input: 1_000_000, cached: 600_000 })]);

    const result = await evaluate();

    // 400k uncached at 7.5 + 600k cached at 0.75
    expect(result.score).toBeCloseTo(3 + 0.45);
    expect(result.explanation).toContain('600000 cached');
  });

  it('prices cache writes at the cache-write rate', async () => {
    mockResponse([chat(SOL, { input: 1_000_000, cached: 200_000, writes: 400_000 })]);

    const result = await evaluate();

    // 400k uncached at 7.5 + 200k cached at 0.75 + 400k written at 9.375
    expect(result.score).toBeCloseTo(3 + 0.15 + 3.75);
    expect(result.explanation).toContain('200000 cached, 400000 cache writes');
  });

  it('prices requests above the long-context threshold at the higher tier', async () => {
    mockResponse([chat(SOL, { input: 1_000_000, tier: 272_000 }), chat(SOL, { input: 1_000_000 })]);

    const result = await evaluate();

    expect(result.score).toBeCloseTo(15 + 7.5);
    expect(result.explanation).toContain(`${SOL} (prompts >272k)`);
  });

  it('reports no score without retrying when a model has no price', async () => {
    mockResponse([
      chat(SOL, { input: 1_000_000, output: 100_000 }),
      chat('acme-unreleased-model', { input: 5_000, output: 500 }),
    ]);

    const result = await evaluate();

    expect(result.score).toBeNull();
    expect(result.label).toBe('unavailable');
    expect(result.explanation).toContain(
      'Could not price acme-unreleased-model (no EIS list price)'
    );
    expect(queryMock()).toHaveBeenCalledTimes(1);
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  it('reports no score without retrying when a span has output but no input tokens', async () => {
    queryMock().mockResolvedValue({
      columns: [...COLUMNS, { name: 'output_only_spans', type: 'long' }],
      values: [[...chat(SOL, { input: 1_000_000, output: 100_000 }), 1]],
    });

    const result = await evaluate();

    expect(result.score).toBeNull();
    expect(result.label).toBe('unavailable');
    expect(result.explanation).toContain(
      `Could not price ${SOL} (1 span reports output tokens without input tokens)`
    );
    expect(queryMock()).toHaveBeenCalledTimes(1);
  });

  it('reports spans without a model as unpriced', async () => {
    mockResponse([chat(null, { input: 5_000, output: 500 })]);

    const result = await evaluate();

    expect(result.score).toBeNull();
    expect(result.explanation).toContain('Could not price unknown (no EIS list price)');
  });

  it('reports no score when cache reads and writes exceed input tokens', async () => {
    mockResponse([chat(SOL, { input: 1_000, cached: 600, writes: 500 })]);

    const result = await evaluate();

    expect(result.score).toBeNull();
    expect(result.label).toBe('unavailable');
    expect(result.explanation).toContain(
      `Could not price ${SOL} (cache reads and writes exceed input tokens)`
    );
  });

  it('retries when the trace has no chat spans indexed yet', async () => {
    queryMock()
      .mockResolvedValueOnce({ columns: COLUMNS, values: [] })
      .mockResolvedValueOnce({ columns: COLUMNS, values: [chat(SOL, { input: 1_000_000 })] });

    const promise = evaluate();
    await jest.advanceTimersByTimeAsync(60_000);
    const result = await promise;

    expect(result.score).toBeCloseTo(7.5);
    expect(queryMock()).toHaveBeenCalledTimes(2);
  });

  it('describes a potentially incomplete result from the response it was scored on', async () => {
    queryMock()
      .mockResolvedValueOnce({ columns: COLUMNS, values: [chat(SOL, { input: 0 })] })
      .mockResolvedValue({ columns: COLUMNS, values: [] });

    const promise = evaluate();
    await jest.advanceTimersByTimeAsync(300_000);
    const result = await promise;

    expect(result.score).toBeNull();
    expect(result.metadata?.partialScore).toBe(0);
    expect(result.label).toBe('potentially_incomplete');
    expect(result.explanation).toContain('may be based on incomplete trace data');
    expect(result.explanation).toContain(SOL);
    expect(result.metadata?.incomplete).toBe(true);
    expect(result.metadata?.models).toHaveLength(1);
    expect(mockLog.error).not.toHaveBeenCalled();
  });

  describe('when cache columns are missing from the mapping', () => {
    it('prices all input at the uncached rate without cache reads', async () => {
      mappedFields(CACHE_WRITE_FIELD);
      queryMock().mockResolvedValue(
        withoutColumns(['cached_tokens'], [chat(SOL, { input: 1_000_000 })])
      );

      const result = await evaluate();

      expect(result.score).toBeCloseTo(7.5);
      expect(result.explanation).toContain('cache reads not reported');
      expect(queryMock().mock.calls[0][0].query).not.toContain('cache_read');
      expect(queryMock().mock.calls[0][0].query).toContain('cache_write');
    });

    it('prices cache reads without cache writes', async () => {
      mappedFields(CACHE_READ_FIELD);
      queryMock().mockResolvedValue(
        withoutColumns(['cache_write_tokens'], [chat(SOL, { input: 1_000_000, cached: 600_000 })])
      );

      const result = await evaluate();

      expect(result.score).toBeCloseTo(3 + 0.45);
      expect(result.explanation).toContain('600000 cached, cache writes not reported');
      expect(queryMock().mock.calls[0][0].query).not.toContain('cache_write');
    });

    it('re-reads the mapping on retries', async () => {
      fieldCapsMock()
        .mockResolvedValueOnce({ indices: [], fields: {} })
        .mockResolvedValue({
          indices: [],
          fields: { [CACHE_READ_FIELD]: {}, [CACHE_WRITE_FIELD]: {} },
        });
      queryMock()
        .mockResolvedValueOnce(withoutColumns(['cached_tokens', 'cache_write_tokens'], []))
        .mockResolvedValueOnce({
          columns: COLUMNS,
          values: [chat(SOL, { input: 1_000_000, writes: 400_000 })],
        });

      const promise = evaluate();
      await jest.advanceTimersByTimeAsync(60_000);
      const result = await promise;

      // 600k uncached at 7.5 + 400k written at 9.375
      expect(result.score).toBeCloseTo(4.5 + 3.75);
      expect(fieldCapsMock()).toHaveBeenCalledTimes(2);
      expect(queryMock().mock.calls[0][0].query).not.toContain('cache_');
      expect(queryMock().mock.calls[1][0].query).toContain('cache_write');
    });
  });

  it('keeps a rejected query a hard failure', async () => {
    queryMock().mockRejectedValue(
      new Error('verification_exception: Unknown column [typo_column]')
    );

    const promise = evaluate();
    await jest.advanceTimersByTimeAsync(300_000);
    const result = await promise;

    expect(result.label).toBe('error');
    expect(queryMock()).toHaveBeenCalledTimes(6);
    expect(mockLog.error).toHaveBeenCalled();
  });
});

describe('getModelPrice', () => {
  it('resolves both traced model ids and EIS connector ids', () => {
    expect(getModelPrice(SOL)).toBeDefined();
    expect(getModelPrice('eis-openai-gpt-5-6-sol')).toEqual(getModelPrice(SOL));
  });

  it('returns undefined for unknown models', () => {
    expect(getModelPrice('acme-unreleased-model')).toBeUndefined();
    expect(getModelPrice('constructor')).toBeUndefined();
    expect(getModelPrice(undefined)).toBeUndefined();
  });
});

describe('getTokenRates', () => {
  it('switches to the long-context rates at the threshold', () => {
    const price = priceOf(SOL);

    expect(getTokenRates(price, 0).input).toBe(7.5);
    expect(getTokenRates(price, 272_000).input).toBe(15);
  });

  it('keeps the base rates for models without a long-context tier', () => {
    expect(getTokenRates(priceOf(FLASH_LITE), 272_000).input).toBe(0.45);
  });
});

describe('estimateCostUsd', () => {
  it('falls back to the input rate when the model has no cache prices', () => {
    const usage = {
      inputTokens: 1_000_000,
      cachedTokens: 300_000,
      cacheWriteTokens: 200_000,
      outputTokens: 0,
    };

    expect(
      estimateCostUsd(usage, { input: 2, cachedInput: null, cacheWrite: null, output: 10 })
    ).toBeCloseTo(2);
  });
});
