/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import {
  estimateCostUsd,
  getEisModelPrices,
  getModelPrice,
  getTokenRates,
} from '@kbn/eis-model-pricing';
import type { EisModelPrices, ModelPriceTable } from '@kbn/eis-model-pricing';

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

/**
 * The EIS prices a run costs its tokens with: the live catalog, or the snapshot when it cannot be
 * read. Fetched once for the run, so every question is priced from the same table.
 */
export const loadEisPrices = async (log: ToolingLog): Promise<EisModelPrices> => {
  const prices = await getEisModelPrices({
    onWarning: (message) => log.warning(`EIS price catalog: ${message}`),
  });
  if (prices.source === 'snapshot') {
    log.warning(
      `Could not read the EIS price catalog (${prices.error}); pricing with the ${prices.snapshotDate} snapshot`
    );
  } else {
    log.info(`Pricing with the live EIS price catalog (version ${prices.version})`);
  }
  return prices;
};

/**
 * One model call's tokens. `promptTokens` is the size of the prompt of the request, which picks the
 * model's price tier, when it is not the call's own input tokens.
 */
export interface SpendCall {
  model: string;
  tokens: TokenCounts;
  promptTokens?: number;
}

/**
 * Prices each call at its own tier and adds them up. The tier follows the prompt of one request, so
 * calls are priced one by one and not from the sum of their tokens. A model with no price is
 * counted as unpriced.
 */
export const buildStageSpend = (
  calls: ReadonlyArray<SpendCall>,
  prices: ModelPriceTable
): StageSpend => {
  let total = EMPTY_TOKENS;
  let costUsd = 0;
  let unpricedTokens = 0;
  const models = new Set<string>();

  for (const { model: id, tokens, promptTokens = tokens.inputTokens } of calls) {
    const model = normalizeModelId(id);
    models.add(model);
    total = addTokens(total, tokens);
    const price = getModelPrice(model, prices);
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
      getTokenRates(price, promptTokens)
    );
  }

  return {
    ...total,
    costUsd: unpricedTokens > 0 ? null : costUsd,
    unpricedTokens,
    models: [...models],
  };
};
