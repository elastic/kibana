/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ModelPriceTable } from '@kbn/eis-model-pricing';
import {
  buildEstimatedCostQuery,
  getEstimatedCostColumns,
  parseEstimatedCostUsage,
  summarizeEstimatedCost,
} from './estimated_cost';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const OTHER_TRACE_ID = '1bf7651916cd43dd8448eb211c80319d';
const MODEL = 'acme-model-1.0';

// $10 input, $1 cached, $20 output per 1M tokens; $20 input once a prompt exceeds 200k tokens.
const PRICES: ModelPriceTable = {
  'acme-model-1-0': {
    input: 10,
    cachedInput: 1,
    cacheWrite: null,
    output: 20,
    effectiveFrom: '2026-01-01',
    longContext: {
      aboveInputTokens: 200_000,
      input: 20,
      cachedInput: 2,
      cacheWrite: null,
      output: 40,
    },
  },
};

const ALL_CACHE_COLUMNS = { withCacheReads: true, withCacheWrites: true };

const columns = [
  { name: 'input_tokens' },
  { name: 'cached_tokens' },
  { name: 'output_tokens' },
  { name: 'trace_ids' },
  { name: 'model' },
  { name: 'prompt_tier' },
];

describe('getEstimatedCostColumns', () => {
  const withMappedFields = (fields: string[]) => ({
    fieldCaps: jest.fn().mockResolvedValue({
      fields: Object.fromEntries(fields.map((field) => [field, {}])),
    }),
  });

  it('reports the cache fields the cluster maps and the usage fields it does not', async () => {
    await expect(
      getEstimatedCostColumns(
        withMappedFields([
          'attributes.gen_ai.usage.input_tokens',
          'attributes.gen_ai.request.model',
          'attributes.gen_ai.usage.cache_read.input_tokens',
        ])
      )
    ).resolves.toEqual({
      withCacheReads: true,
      withCacheWrites: false,
      unmappedUsageFields: [
        'attributes.gen_ai.usage.output_tokens',
        'attributes.gen_ai.response.model',
      ],
    });
  });
});

describe('buildEstimatedCostQuery', () => {
  it('matches one trace by equality and several with IN', () => {
    expect(buildEstimatedCostQuery([TRACE_ID], ALL_CACHE_COLUMNS, PRICES)).toContain(
      `trace.id == "${TRACE_ID}"`
    );
    expect(
      buildEstimatedCostQuery([OTHER_TRACE_ID, TRACE_ID], ALL_CACHE_COLUMNS, PRICES)
    ).toContain(`trace.id IN ("${OTHER_TRACE_ID}", "${TRACE_ID}")`);
  });

  it('keeps spans that report any usage without input tokens and counts them', () => {
    const query = buildEstimatedCostQuery([TRACE_ID], ALL_CACHE_COLUMNS, PRICES);

    expect(query).toContain(
      'WHERE prompt_tokens IS NOT NULL OR completion_tokens IS NOT NULL OR cache_reads IS NOT NULL OR cache_writes IS NOT NULL'
    );
    expect(query).toContain('spans_without_input = SUM(CASE(prompt_tokens IS NULL, 1, 0))');
  });

  it('keeps only the mapped cache columns in the usage filter', () => {
    const query = buildEstimatedCostQuery(
      [TRACE_ID],
      { withCacheReads: false, withCacheWrites: false },
      PRICES
    );

    expect(query).toContain('WHERE prompt_tokens IS NOT NULL OR completion_tokens IS NOT NULL\n');
  });

  it('only sums the cache columns the cluster maps', () => {
    const query = buildEstimatedCostQuery(
      [TRACE_ID],
      { withCacheReads: true, withCacheWrites: false },
      PRICES
    );

    expect(query).toContain('cache_read');
    expect(query).not.toContain('cache_write');
  });

  it('buckets prompts by the tier boundaries in the price table', () => {
    expect(buildEstimatedCostQuery([TRACE_ID], ALL_CACHE_COLUMNS, PRICES)).toContain(
      'prompt_tier = CASE(prompt_tokens > 200000, 200000, 0)'
    );
    expect(buildEstimatedCostQuery([TRACE_ID], ALL_CACHE_COLUMNS, {})).toContain('prompt_tier = 0');
  });

  it('rejects a trace id that is not hex, since it is interpolated into the query', () => {
    expect(() => buildEstimatedCostQuery(['" OR true OR "'], ALL_CACHE_COLUMNS, PRICES)).toThrow(
      'Invalid trace id'
    );
    expect(() => buildEstimatedCostQuery([], ALL_CACHE_COLUMNS, PRICES)).toThrow(
      'Invalid trace id'
    );
  });
});

describe('parseEstimatedCostUsage', () => {
  it('prices cache reads at the cached rate and marks absent cache writes unreported', () => {
    const [usage] = parseEstimatedCostUsage(
      { columns, values: [[1_000_000, 600_000, 0, TRACE_ID, MODEL, 0]] },
      PRICES
    );

    expect(usage).toEqual(
      expect.objectContaining({
        model: MODEL,
        cachedTokens: 600_000,
        cacheReported: true,
        cacheWriteReported: false,
        priceEffectiveFrom: '2026-01-01',
      })
    );
    // 400k uncached at 10 + 600k cached at 1
    expect(usage.costUsd).toBeCloseTo(4 + 0.6);
  });

  it('falls back to "unknown" when a row has no model', () => {
    const [usage] = parseEstimatedCostUsage(
      { columns, values: [[5_000, null, 500, TRACE_ID, null, 0]] },
      PRICES
    );

    expect(usage.model).toBe('unknown');
    expect(usage.costUsd).toBeNull();
    expect(usage.unpricedReason).toBe('no EIS list price');
  });

  it('leaves usage unpriced when spans report usage without input tokens', () => {
    const [usage] = parseEstimatedCostUsage(
      {
        columns: [...columns, { name: 'spans_without_input' }],
        values: [[1_000_000, 0, 50_000, TRACE_ID, MODEL, 0, 2]],
      },
      PRICES
    );

    expect(usage).toEqual(
      expect.objectContaining({
        costUsd: null,
        spansWithoutInput: 2,
        unpricedReason: '2 spans report token usage without input tokens',
      })
    );
  });

  it('prices usage normally when every span reports input tokens', () => {
    const [usage] = parseEstimatedCostUsage(
      {
        columns: [...columns, { name: 'spans_without_input' }],
        values: [[1_000_000, 0, 0, TRACE_ID, MODEL, 0, 0]],
      },
      PRICES
    );

    expect(usage.costUsd).toBeCloseTo(10);
    expect(usage).not.toHaveProperty('spansWithoutInput');
  });

  it('leaves usage unpriced when cache reads and writes exceed input', () => {
    const [usage] = parseEstimatedCostUsage(
      { columns, values: [[1_000, 2_000, 0, TRACE_ID, MODEL, 0]] },
      PRICES
    );

    expect(usage.costUsd).toBeNull();
    expect(usage.unpricedReason).toBe('cache reads and writes exceed input tokens');
  });
});

describe('summarizeEstimatedCost', () => {
  it('totals every priced model and tier', () => {
    const usages = parseEstimatedCostUsage(
      {
        columns,
        values: [
          [1_000_000, 0, 100_000, TRACE_ID, MODEL, 0],
          [1_000_000, 0, 0, TRACE_ID, MODEL, 200_000],
        ],
      },
      PRICES
    );

    const { costUsd, explanation } = summarizeEstimatedCost(usages);

    // 10 + 0.1 * 20 below the threshold, 20 above it
    expect(costUsd).toBeCloseTo(12 + 20);
    expect(explanation).toContain(`${MODEL} (prompts >200k)`);
    expect(explanation).toContain('(at $10 input, $1 cached, $20 output per 1M tokens');
  });

  it('caps the explanation at the route limit and points at the metadata', () => {
    const usages = parseEstimatedCostUsage(
      {
        columns,
        values: Array.from({ length: 100 }, (_, index) => [
          1_000,
          0,
          100,
          TRACE_ID,
          `acme-unreleased-model-with-a-long-name-${index}`,
          0,
        ]),
      },
      PRICES
    );

    const { explanation } = summarizeEstimatedCost(usages);

    expect(explanation).toHaveLength(8_192);
    expect(explanation).toMatch(/metadata\.models has the full breakdown\)$/);
  });

  it('leaves the total unpriced when any model is', () => {
    const usages = parseEstimatedCostUsage(
      {
        columns,
        values: [
          [1_000_000, 0, 0, TRACE_ID, MODEL, 0],
          [5_000, 0, 500, TRACE_ID, 'acme-unreleased-model', 0],
        ],
      },
      PRICES
    );

    const { costUsd, explanation } = summarizeEstimatedCost(usages);

    expect(costUsd).toBeNull();
    expect(explanation).toContain('Could not price acme-unreleased-model (no EIS list price)');
  });
});
