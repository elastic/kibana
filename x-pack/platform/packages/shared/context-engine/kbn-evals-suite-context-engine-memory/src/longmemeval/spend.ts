/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { estimateCostUsd, getModelPrice, getTokenRates, PRICE_TABLE_VERSION } from '@kbn/evals';

export { PRICE_TABLE_VERSION };

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

/** The tokens of one stage (dreaming or answering) and what they cost at the static price table. */
export interface StageSpend extends TokenCounts {
  /** `null` when any of the tokens belongs to a model with no price, never zero. */
  costUsd: number | null;
  unpricedTokens: number;
  models: string[];
}

export const EMPTY_TOKENS: TokenCounts = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

/**
 * The key of the price table for a connector or endpoint id, such as
 * `.anthropic-claude-4.6-sonnet-chat_completion` or `eis-anthropic-claude-4.6-sonnet`.
 */
export const normalizeModelId = (id: string): string =>
  id
    .trim()
    .toLowerCase()
    .replace(/^\./, '')
    .replace(/^eis-/, '')
    .replace(/-(chat_completion|completion)$/, '')
    .replace(/[._]/g, '-');

export const addTokens = (a: TokenCounts, b: TokenCounts): TokenCounts => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cachedTokens: a.cachedTokens + b.cachedTokens,
});

/** Prices the tokens of each model and adds them up. A model with no price is counted as unpriced. */
export const buildStageSpend = (perModel: Readonly<Record<string, TokenCounts>>): StageSpend => {
  let total = EMPTY_TOKENS;
  let costUsd = 0;
  let unpricedTokens = 0;
  const models: string[] = [];

  for (const [modelId, tokens] of Object.entries(perModel)) {
    const model = normalizeModelId(modelId);
    models.push(model);
    total = addTokens(total, tokens);
    const price = getModelPrice(model);
    if (!price) {
      unpricedTokens += tokens.inputTokens + tokens.outputTokens;
      continue;
    }
    costUsd += estimateCostUsd(
      {
        inputTokens: tokens.inputTokens,
        cachedTokens: tokens.cachedTokens,
        cacheWriteTokens: 0,
        outputTokens: tokens.outputTokens,
      },
      getTokenRates(price, tokens.inputTokens)
    );
  }

  return { ...total, costUsd: unpricedTokens > 0 ? null : costUsd, unpricedTokens, models };
};
