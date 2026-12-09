/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildStageSpend, normalizeModelId } from './spend';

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
  it('prices the tokens of a model at the static table', () => {
    const spend = buildStageSpend({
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
    const uncached = buildStageSpend({
      'anthropic-claude-4.6-sonnet': { inputTokens: 100_000, outputTokens: 0, cachedTokens: 0 },
    });
    const cached = buildStageSpend({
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
    const spend = buildStageSpend({
      'anthropic-claude-4.6-sonnet': { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
      'google-gemini-3.0-flash': { inputTokens: 1_000_000, outputTokens: 0, cachedTokens: 0 },
    });

    expect(spend.costUsd).toBeCloseTo(4.5 + 0.75, 4);
    expect(spend.inputTokens).toBe(2_000_000);
  });

  it('reports no cost, not zero, when a model has no price', () => {
    const spend = buildStageSpend({
      'anthropic-claude-4.6-sonnet': { inputTokens: 1_000, outputTokens: 100, cachedTokens: 0 },
      'some-unknown-model': { inputTokens: 5_000, outputTokens: 500, cachedTokens: 0 },
    });

    expect(spend.costUsd).toBeNull();
    expect(spend.unpricedTokens).toBe(5_500);
    expect(spend.inputTokens).toBe(6_000);
  });

  it('costs nothing for no tokens', () => {
    expect(buildStageSpend({}).costUsd).toBe(0);
  });
});
