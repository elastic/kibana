/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  estimateCostUsd,
  getLongContextThresholds,
  getModelPrice,
  getPriceTableVersion,
  getTokenRates,
  toModelPriceKey,
} from './pricing';
import { EIS_MODEL_PRICES } from './snapshot';
import type { ModelPrice, ModelPriceTable } from './types';

const longContext = {
  aboveInputTokens: 272_000,
  input: 15,
  cachedInput: 1.5,
  cacheWrite: 18.75,
  output: 63,
};
const tiered: ModelPrice = {
  input: 7.5,
  cachedInput: 0.75,
  cacheWrite: 9.375,
  output: 42,
  longContext,
};
const prices: ModelPriceTable = {
  'openai-gpt-5-6-sol': tiered,
  'google-gemini-4-neon': { input: 2, cachedInput: null, cacheWrite: null, output: 10 },
};

describe('getModelPrice', () => {
  it('accepts traced model ids and EIS connector ids', () => {
    expect(toModelPriceKey('openai-gpt-5.6-sol')).toBe('openai-gpt-5-6-sol');
    expect(getModelPrice('openai-gpt-5.6-sol', prices)).toBe(tiered);
    expect(getModelPrice('eis-openai-gpt-5-6-sol', prices)).toBe(tiered);
    expect(getModelPrice('unknown-model', prices)).toBeUndefined();
    expect(getModelPrice(undefined, prices)).toBeUndefined();
  });

  it('defaults to the bundled snapshot, which prices the models the suites run', () => {
    expect(getModelPrice('anthropic-claude-5.5-sonnet')).toBeDefined();
    expect(getModelPrice('google-gemini-4-neon')).toBeDefined();
    expect(Object.keys(EIS_MODEL_PRICES).length).toBeGreaterThan(50);
  });
});

describe('getTokenRates', () => {
  it('uses the long-context rates once the prompt passes the tier boundary', () => {
    expect(getTokenRates(tiered, 0).input).toBe(7.5);
    expect(getTokenRates(tiered, 272_000).input).toBe(15);
  });
});

describe('getLongContextThresholds', () => {
  it('lists the tier boundaries in the table, largest first', () => {
    expect(
      getLongContextThresholds({
        ...prices,
        other: { ...tiered, longContext: { ...longContext, aboveInputTokens: 200_000 } },
      })
    ).toEqual([272_000, 200_000]);
  });
});

describe('getPriceTableVersion', () => {
  it('is the same for equal prices in any key order and changes with any rate', () => {
    const reordered: ModelPriceTable = {
      'google-gemini-4-neon': { output: 10, cacheWrite: null, cachedInput: null, input: 2 },
      'openai-gpt-5-6-sol': tiered,
    };
    expect(getPriceTableVersion(reordered)).toBe(getPriceTableVersion(prices));
    expect(getPriceTableVersion(prices)).toMatch(/^[0-9a-f]{14}$/);
    expect(
      getPriceTableVersion({
        ...prices,
        'google-gemini-4-neon': { ...prices['google-gemini-4-neon'], output: 11 },
      })
    ).not.toBe(getPriceTableVersion(prices));
  });
});

describe('estimateCostUsd', () => {
  it('prices uncached input, cache reads, cache writes and output separately', () => {
    const cost = estimateCostUsd(
      {
        inputTokens: 1_000_000,
        cachedTokens: 400_000,
        cacheWriteTokens: 100_000,
        outputTokens: 10_000,
      },
      getTokenRates(tiered, 0)
    );
    // 500k uncached * 7.5 + 400k cached * 0.75 + 100k written * 9.375 + 10k output * 42, per 1M.
    expect(cost).toBeCloseTo(3.75 + 0.3 + 0.9375 + 0.42);
  });

  it('charges the input rate for cache traffic when the model has no cache price', () => {
    const cost = estimateCostUsd(
      { inputTokens: 1_000_000, cachedTokens: 500_000, cacheWriteTokens: 0, outputTokens: 0 },
      prices['google-gemini-4-neon']
    );
    expect(cost).toBeCloseTo(2);
  });

  it('rejects cache traffic larger than the input it is part of', () => {
    expect(() =>
      estimateCostUsd(
        { inputTokens: 100, cachedTokens: 80, cacheWriteTokens: 30, outputTokens: 0 },
        getTokenRates(tiered, 0)
      )
    ).toThrow(RangeError);
  });
});
