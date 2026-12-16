/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseEisPriceCatalog, PriceCatalogError } from './catalog';

const row = (
  id: string,
  amount: number,
  { start = '2026-01-01T00:00:00Z', end = null }: { start?: string; end?: string | null } = {}
) => ({
  id: `global.inference-chat-${id}`,
  product_type: 'inference',
  unit: '1M Token',
  unit_amount: amount,
  start,
  end,
});

const effectiveAt = new Date('2026-06-01T00:00:00Z');

describe('parseEisPriceCatalog', () => {
  it('reads flat prices, with the 5 minute cache write as the default and the 1 hour one alongside', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_anthropic-claude-5-5-sonnet', 3),
        row('output_anthropic-claude-5-5-sonnet', 14),
        row('cache-read_anthropic-claude-5-5-sonnet', 0.3),
        row('cache-write-5m_anthropic-claude-5-5-sonnet', 3.75),
        row('cache-write-1h_anthropic-claude-5-5-sonnet', 6),
      ],
      { effectiveAt }
    );

    expect(prices).toEqual({
      'anthropic-claude-5-5-sonnet': {
        input: 3,
        cachedInput: 0.3,
        cacheWrite: 3.75,
        cacheWrite1h: 6,
        output: 14,
        effectiveFrom: '2026-01-01',
      },
    });
  });

  it('keeps the upper prompt-size tier as longContext', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-5-6-sol_0-272k', 7.5),
        row('input_openai-gpt-5-6-sol_272k-inf', 15),
        row('output_openai-gpt-5-6-sol_0-272k', 42),
        row('output_openai-gpt-5-6-sol_272k-inf', 63),
        row('cache-read_openai-gpt-5-6-sol_0-272k', 0.75),
        row('cache-read_openai-gpt-5-6-sol_272k-inf', 1.5),
        row('cache-write_openai-gpt-5-6-sol_0-272k', 9.375),
        row('cache-write_openai-gpt-5-6-sol_272k-inf', 18.75),
      ],
      { effectiveAt }
    );

    expect(prices['openai-gpt-5-6-sol']).toEqual({
      input: 7.5,
      cachedInput: 0.75,
      cacheWrite: 9.375,
      output: 42,
      longContext: {
        aboveInputTokens: 272_000,
        input: 15,
        cachedInput: 1.5,
        cacheWrite: 18.75,
        output: 63,
        effectiveFrom: '2026-01-01',
      },
      effectiveFrom: '2026-01-01',
    });
  });

  it('reads the latest generation in effect, ignoring expired and future prices', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_google-gemini-4-neon', 2, { end: '2026-03-01T00:00:00Z' }),
        row('input_google-gemini-4-neon', 1.5, { start: '2026-03-01T00:00:00Z' }),
        row('input_google-gemini-4-neon', 9, { start: '2026-09-01T00:00:00Z' }),
        row('output_google-gemini-4-neon', 10),
      ],
      { effectiveAt }
    );

    expect(prices['google-gemini-4-neon']).toEqual({
      input: 1.5,
      cachedInput: null,
      cacheWrite: null,
      output: 10,
      effectiveFrom: '2026-03-01',
    });
  });

  it('reads the latest generation per operation, so a superseded flat price does not beat newer tiers', () => {
    const later = { start: '2026-09-01T00:00:00Z' };
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-5-6-luna', 1.5, { start: '2026-08-01T00:00:00Z' }),
        row('output_openai-gpt-5-6-luna', 8.4, { start: '2026-08-01T00:00:00Z' }),
        row('cache-read_openai-gpt-5-6-luna_0-272k', 0.03, later),
        row('cache-read_openai-gpt-5-6-luna_272k-inf', 0.06, later),
        row('input_openai-gpt-5-6-luna_0-272k', 0.3, later),
        row('input_openai-gpt-5-6-luna_272k-inf', 0.6, later),
        row('output_openai-gpt-5-6-luna_0-272k', 1.68, later),
        row('output_openai-gpt-5-6-luna_272k-inf', 2.52, later),
        row('cache-write_openai-gpt-5-6-luna_0-272k', 0.375, later),
      ],
      { effectiveAt: new Date('2026-10-01T00:00:00Z') }
    );

    expect(prices['openai-gpt-5-6-luna']).toEqual({
      input: 0.3,
      cachedInput: 0.03,
      cacheWrite: 0.375,
      output: 1.68,
      longContext: {
        aboveInputTokens: 272_000,
        input: 0.6,
        cachedInput: 0.06,
        cacheWrite: null,
        output: 2.52,
        effectiveFrom: '2026-09-01',
      },
      effectiveFrom: '2026-09-01',
    });
  });

  it('keeps the other tier when the catalog reprices only one', () => {
    const repriced = { start: '2026-11-01T00:00:00Z' };
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-5-6-sol_0-272k', 7.5),
        row('input_openai-gpt-5-6-sol_272k-inf', 15),
        row('input_openai-gpt-5-6-sol_272k-inf', 12, repriced),
        row('output_openai-gpt-5-6-sol_0-272k', 42),
        row('output_openai-gpt-5-6-sol_272k-inf', 63),
      ],
      { effectiveAt: new Date('2026-12-01T00:00:00Z') }
    );

    // Only the repriced upper tier takes the new date; the base rates keep theirs.
    expect(prices['openai-gpt-5-6-sol']).toMatchObject({
      input: 7.5,
      output: 42,
      longContext: {
        aboveInputTokens: 272_000,
        input: 12,
        output: 63,
        effectiveFrom: '2026-11-01',
      },
      effectiveFrom: '2026-01-01',
    });
  });

  it('does not extend a lower-tier cache discount above its boundary', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-terra', 2),
        row('output_openai-gpt-6-terra', 8),
        row('cache-read_openai-gpt-6-terra_0-200k', 0.2),
      ],
      { effectiveAt }
    );

    expect(prices['openai-gpt-6-terra']).toMatchObject({
      cachedInput: 0.2,
      longContext: { aboveInputTokens: 200_000, input: 2, cachedInput: null, output: 8 },
    });
  });

  it('skips rows whose price overflows once converted to 1M tokens', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-sol', 3),
        row('output_openai-gpt-6-sol', 14),
        { ...row('input_overflow-model', 1e308), unit: '1 Token' },
        row('output_overflow-model', 1),
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(Object.keys(prices)).toEqual(['openai-gpt-6-sol']);
    expect(warnings).toEqual([
      expect.stringContaining('overflows per 1M tokens'),
      expect.stringContaining('"overflow-model"'),
    ]);
  });

  it('does not pair a tier from before a flat price with a newer tier', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-5-6-sol_0-272k', 7.5),
        row('input_openai-gpt-5-6-sol_272k-inf', 15),
        row('input_openai-gpt-5-6-sol', 5, { start: '2026-03-01T00:00:00Z' }),
        row('input_openai-gpt-5-6-sol_272k-inf', 12, { start: '2026-06-01T00:00:00Z' }),
        row('output_openai-gpt-5-6-sol', 40),
        row('input_openai-gpt-6-sol', 3),
        row('output_openai-gpt-6-sol', 14),
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(Object.keys(prices)).toEqual(['openai-gpt-6-sol']);
    expect(warnings).toEqual([expect.stringContaining('"openai-gpt-5-6-sol"')]);
  });

  it('gives a flat model long-context rates when only its cache prices are tiered', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-terra', 2),
        row('output_openai-gpt-6-terra', 8),
        row('cache-read_openai-gpt-6-terra_0-200k', 0.2),
        row('cache-read_openai-gpt-6-terra_200k-inf', 0.4),
      ],
      { effectiveAt }
    );

    expect(prices['openai-gpt-6-terra']).toMatchObject({
      input: 2,
      cachedInput: 0.2,
      output: 8,
      longContext: { aboveInputTokens: 200_000, input: 2, cachedInput: 0.4, output: 8 },
    });
  });

  it('skips rows whose tier boundary is not a safe number', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-sol', 3),
        row('output_openai-gpt-6-sol', 14),
        row(`input_huge-model_0-${'9'.repeat(400)}k`, 1),
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(Object.keys(prices)).toEqual(['openai-gpt-6-sol']);
    expect(warnings).toEqual([expect.stringContaining('huge-model')]);
  });

  it('applies a flat cache price to both tiers of a model priced by prompt size', () => {
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-luna_0-272k', 0.3),
        row('input_openai-gpt-6-luna_272k-inf', 0.6),
        row('output_openai-gpt-6-luna_0-272k', 1.68),
        row('output_openai-gpt-6-luna_272k-inf', 2.52),
        row('cache-read_openai-gpt-6-luna', 0.03),
      ],
      { effectiveAt }
    );

    expect(prices['openai-gpt-6-luna']).toMatchObject({
      cachedInput: 0.03,
      longContext: { aboveInputTokens: 272_000, input: 0.6, cachedInput: 0.03 },
    });
  });

  it('warns when one generation lists the same price twice, keeping the last row', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_anthropic-claude-5-5-haiku', 1),
        row('output_anthropic-claude-5-5-haiku', 5),
        row('cache-write_anthropic-claude-5-5-haiku', 1.2),
        row('cache-write-5m_anthropic-claude-5-5-haiku', 1.25),
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(prices['anthropic-claude-5-5-haiku'].cacheWrite).toBe(1.25);
    expect(warnings).toEqual([
      expect.stringContaining('"anthropic-claude-5-5-haiku" lists more than one cacheWrite price'),
    ]);
  });

  it('skips models whose latest input or output prices are an incomplete or mixed tier set', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-sol', 3),
        row('output_openai-gpt-6-sol', 14),
        row('input_missing-upper-input_0-272k', 1),
        row('output_missing-upper-input_0-272k', 2),
        row('output_missing-upper-input_272k-inf', 3),
        row('input_flat-and-tiered', 1),
        row('input_flat-and-tiered_0-272k', 1),
        row('input_flat-and-tiered_272k-inf', 2),
        row('output_flat-and-tiered', 4),
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(Object.keys(prices)).toEqual(['openai-gpt-6-sol']);
    expect(warnings).toEqual([
      expect.stringContaining('"flat-and-tiered"'),
      expect.stringContaining('"missing-upper-input"'),
    ]);
  });

  it("reads each row's unit and converts its price to USD per 1M tokens", () => {
    const prices = parseEisPriceCatalog(
      [
        { ...row('input_google-gemini-4-neon', 0.002), unit: '1K Token' },
        { ...row('output_google-gemini-4-neon', 10), unit: '1M Tokens' },
        { ...row('cache-read_google-gemini-4-neon', 0.0000005), unit: '1 Token' },
      ],
      { effectiveAt }
    );

    expect(prices['google-gemini-4-neon']).toEqual({
      input: 2,
      cachedInput: 0.5,
      cacheWrite: null,
      output: 10,
      effectiveFrom: '2026-01-01',
    });
  });

  it('skips models without input or output prices, rows of other products and invalid rows', () => {
    const warnings: string[] = [];
    const prices = parseEisPriceCatalog(
      [
        row('input_openai-gpt-6-sol', 3),
        row('output_openai-gpt-6-sol', 14),
        row('input_input-only-model', 1),
        { ...row('input_bad-unit-model', 1), unit: '1 Image' },
        { id: 'global.inference-decide_typesafe-jev-1-13', product_type: 'inference' },
        { id: 'global.elasticsearch-ram', product_type: 'elasticsearch' },
      ],
      { effectiveAt, onWarning: (message) => warnings.push(message) }
    );

    expect(Object.keys(prices)).toEqual(['openai-gpt-6-sol']);
    expect(warnings).toEqual([
      expect.stringContaining('global.inference-chat-input_bad-unit-model'),
      expect.stringContaining('"input-only-model"'),
    ]);
  });

  it('rejects a payload that is not a catalog', () => {
    expect(() => parseEisPriceCatalog({ prices: [] })).toThrow(PriceCatalogError);
    expect(() => parseEisPriceCatalog([])).toThrow('no usable EIS chat models');
  });
});
