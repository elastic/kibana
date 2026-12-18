/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { getEisModelPrices } from '@kbn/eis-model-pricing';
import type { ModelPriceTable } from '@kbn/eis-model-pricing';
import { buildStageSpend, loadEisPrices, normalizeModelId } from './spend';
import type { TokenCounts } from './spend';

jest.mock('@kbn/eis-model-pricing', () => ({
  ...jest.requireActual('@kbn/eis-model-pricing'),
  getEisModelPrices: jest.fn(),
}));

/** Fixed prices, so the costs below do not move with the live catalog. */
const PRICES: ModelPriceTable = {
  'tiered-model': {
    input: 1,
    cachedInput: null,
    cacheWrite: null,
    output: 2,
    longContext: {
      aboveInputTokens: 200_000,
      input: 2,
      cachedInput: null,
      cacheWrite: null,
      output: 4,
    },
  },
  'anthropic-claude-4-6-sonnet': { input: 4.5, cachedInput: 0.45, cacheWrite: 5.625, output: 21 },
  'google-gemini-3-0-flash': { input: 0.75, cachedInput: 0.075, cacheWrite: null, output: 4.2 },
};
/** One call per model, which is how most of the tests below describe a stage. */
const spendOf = (perModel: Record<string, TokenCounts>) =>
  buildStageSpend(
    Object.entries(perModel).map(([model, tokens]) => ({ model, tokens })),
    PRICES
  );

describe('normalizeModelId', () => {
  it.each([
    ['.anthropic-claude-4.6-sonnet-chat_completion', 'anthropic-claude-4-6-sonnet'],
    ['eis-anthropic-claude-4.6-sonnet', 'anthropic-claude-4-6-sonnet'],
    ['anthropic-claude-4.6-sonnet', 'anthropic-claude-4-6-sonnet'],
    [' Google-Gemini-3.0-Flash ', 'google-gemini-3-0-flash'],
  ])('turns %s into the key %s', (id, key) => {
    expect(normalizeModelId(id)).toBe(key);
  });
});

describe('buildStageSpend', () => {
  it('prices the tokens of a model with the table it is given', () => {
    const spend = spendOf({
      '.anthropic-claude-4.6-sonnet-chat_completion': {
        inputTokens: 164_641,
        outputTokens: 14_683,
        cachedTokens: 0,
      },
    });

    // 164,641 x 4.5 + 14,683 x 21 per million tokens.
    expect(spend.costUsd).toBeCloseTo(1.0492, 4);
    expect(spend).toMatchObject({
      inputTokens: 164_641,
      outputTokens: 14_683,
      unpricedTokens: 0,
      models: ['anthropic-claude-4-6-sonnet'],
    });
  });

  it('prices cached tokens at the cache rate', () => {
    const uncached = spendOf({
      'anthropic-claude-4.6-sonnet': { inputTokens: 100_000, outputTokens: 0, cachedTokens: 0 },
    });
    const cached = spendOf({
      'anthropic-claude-4.6-sonnet': {
        inputTokens: 100_000,
        outputTokens: 0,
        cachedTokens: 90_000,
      },
    });

    expect(uncached.costUsd).toBeCloseTo(0.45, 4);
    expect(cached.costUsd).toBeCloseTo(0.045 + 0.0405, 4);
  });

  it('adds up the models of a stage', () => {
    const spend = spendOf({
      'anthropic-claude-4.6-sonnet': { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
      'google-gemini-3.0-flash': { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
    });

    expect(spend.costUsd).toBeCloseTo(4.5 + 0.75, 4);
    expect(spend.inputTokens).toBe(2_000_000);
  });

  it('reports no cost, not zero, when a model has no price', () => {
    const spend = spendOf({
      'anthropic-claude-4.6-sonnet': { inputTokens: 1_000, outputTokens: 100, cachedTokens: 0 },
      'some-unknown-model': { inputTokens: 5_000, outputTokens: 500, cachedTokens: 0 },
    });

    expect(spend.costUsd).toBeNull();
    expect(spend.unpricedTokens).toBe(5_500);
    expect(spend.inputTokens).toBe(6_000);
  });

  it('costs nothing for no tokens', () => {
    expect(spendOf({}).costUsd).toBe(0);
  });
});

describe('buildStageSpend price tiers', () => {
  const call = (inputTokens: number, promptTokens?: number) => ({
    model: 'tiered-model',
    tokens: { inputTokens, outputTokens: 0, cachedTokens: 0 },
    promptTokens,
  });

  it('prices each call at its own tier, not from the sum of the calls', () => {
    // Two calls of 150k each: 300k together is over the tier, but neither call is.
    const spend = buildStageSpend([call(150_000), call(150_000)], PRICES);

    expect(spend.costUsd).toBeCloseTo(0.3, 6);
  });

  it('prices a call whose own prompt is over the tier at the higher rates', () => {
    const spend = buildStageSpend([call(250_000)], PRICES);

    expect(spend.costUsd).toBeCloseTo(0.5, 6);
  });

  it('takes the tier from the prompt size it is given, as for an answer round of many calls', () => {
    // 300k tokens over a round whose largest prompt was 100k: no call was in the higher tier.
    const spend = buildStageSpend([call(300_000, 100_000)], PRICES);

    expect(spend.costUsd).toBeCloseTo(0.3, 6);
  });

  it('adds up the tokens and lists each model once', () => {
    const spend = buildStageSpend([call(1_000), call(2_000)], PRICES);

    expect(spend.inputTokens).toBe(3_000);
    expect(spend.models).toEqual(['tiered-model']);
  });
});

describe('loadEisPrices', () => {
  const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;
  const mockedPrices = getEisModelPrices as jest.MockedFunction<typeof getEisModelPrices>;

  beforeEach(() => jest.clearAllMocks());

  it('returns the live catalog and says which version it priced with', async () => {
    mockedPrices.mockResolvedValue({
      source: 'catalog',
      prices: PRICES,
      version: 'v-live',
      fetchedAt: '2026-12-18T00:00:00Z',
    });

    const prices = await loadEisPrices(log);

    expect(prices.version).toBe('v-live');
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('v-live'));
    expect(log.warning).not.toHaveBeenCalled();
  });

  it('warns when it had to fall back to the snapshot', async () => {
    mockedPrices.mockResolvedValue({
      source: 'snapshot',
      prices: PRICES,
      version: 'v-snap',
      snapshotDate: '2026-11-01',
      error: 'connection refused',
    });

    const prices = await loadEisPrices(log);

    expect(prices.source).toBe('snapshot');
    expect(log.warning).toHaveBeenCalledWith(expect.stringContaining('connection refused'));
  });
});
