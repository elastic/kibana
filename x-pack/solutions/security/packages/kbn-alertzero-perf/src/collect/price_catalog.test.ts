/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  buildPriceMap,
  estimateCostUsd,
  getModelPrice,
  getTokenRates,
  normalizeModelId,
} from './price_catalog';

const sampleRows = JSON.parse(
  readFileSync(resolve(__dirname, '__fixtures__/base_prices_sample.json'), 'utf8')
) as unknown[];

describe('normalizeModelId', () => {
  it('strips eis- and replaces dots with dashes', () => {
    expect(normalizeModelId('eis-openai-gpt-5.6-sol')).toBe('openai-gpt-5-6-sol');
  });
});

describe('buildPriceMap', () => {
  const prices = buildPriceMap(sampleRows);

  it('prices flat models with cache read/write', () => {
    const haiku = getModelPrice(prices, 'anthropic-claude-4-5-haiku');
    expect(haiku).toMatchObject({
      input: 1.5,
      output: 7,
      cacheRead: 0.15,
      cacheWrite: 1.875,
    });
    expect(haiku?.longContext).toBeUndefined();
  });

  it('keeps lower-tier rates as base so tiered models are not $0', () => {
    const luna = getModelPrice(prices, 'openai-gpt-6-luna');
    expect(luna).toMatchObject({
      input: 0.15,
      output: 0.7,
      cacheRead: 0.015,
      cacheWrite: 0.1875,
    });
    expect(luna?.longContext).toMatchObject({
      aboveInputTokens: 272_000,
      input: 0.3,
      output: 1.05,
    });
  });

  it('exposes Claude Sonnet long-context rates above 200k', () => {
    const sonnet = getModelPrice(prices, 'anthropic-claude-4.5-sonnet');
    expect(sonnet?.longContext?.aboveInputTokens).toBe(200_000);
    expect(sonnet?.longContext?.input).toBeGreaterThan(sonnet!.input);
  });
});

describe('getTokenRates / estimateCostUsd', () => {
  const prices = buildPriceMap(sampleRows);
  const luna = getModelPrice(prices, 'openai-gpt-6-luna')!;

  it('uses the standard tier below the threshold', () => {
    const rates = getTokenRates(luna, 3_000);
    expect(rates.input).toBe(0.15);
    expect(
      estimateCostUsd({
        promptTokens: 3074,
        completionTokens: 155,
        rates,
      })
    ).toBeCloseTo((3074 * 0.15 + 155 * 0.7) / 1_000_000, 10);
  });

  it('uses the long-context tier at or above the threshold', () => {
    expect(getTokenRates(luna, 272_000).input).toBe(0.3);
  });

  it('bills thinking tokens as output and prefers cache-write rates', () => {
    const haiku = getModelPrice(prices, 'anthropic-claude-4-5-haiku')!;
    const cost = estimateCostUsd({
      promptTokens: 1000,
      completionTokens: 100,
      thinkingTokens: 50,
      cachedTokens: 200,
      cacheWriteTokens: 100,
      rates: getTokenRates(haiku, 1000),
    });
    // uncached 700 @ 1.5, cached 200 @ 0.15, write 100 @ 1.875, output 150 @ 7
    expect(cost).toBeCloseTo((700 * 1.5 + 200 * 0.15 + 100 * 1.875 + 150 * 7) / 1_000_000, 10);
  });
});
