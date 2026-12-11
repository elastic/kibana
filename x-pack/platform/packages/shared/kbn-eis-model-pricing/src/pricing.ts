/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EIS_MODEL_PRICES } from './snapshot';
import type { ModelPrice, ModelPriceTable, TokenRates, TokenUsage } from './types';

const TOKENS_PER_PRICE_UNIT = 1_000_000;

/** The price table key for a traced EIS model id (`openai-gpt-5.6-sol`) or connector id (`eis-openai-gpt-5-6-sol`). */
export const toModelPriceKey = (model: string): string =>
  model.trim().toLowerCase().replace(/^eis-/, '').replace(/\./g, '-');

/** A model's EIS list price, from `prices` (the bundled snapshot by default). */
export const getModelPrice = (
  model: string | null | undefined,
  prices: ModelPriceTable = EIS_MODEL_PRICES
): ModelPrice | undefined => {
  if (!model) {
    return undefined;
  }
  const key = toModelPriceKey(model);
  return Object.hasOwn(prices, key) ? prices[key] : undefined;
};

/** The prompt-size tier boundaries used in `prices`, largest first. */
export const getLongContextThresholds = (prices: ModelPriceTable = EIS_MODEL_PRICES): number[] =>
  [
    ...new Set(
      Object.values(prices).flatMap(({ longContext }) =>
        longContext ? [longContext.aboveInputTokens] : []
      )
    ),
  ].sort((a, b) => b - a);

/** Picks the rates for requests whose prompt exceeds `promptTier` input tokens (0 for small prompts). */
export const getTokenRates = (
  { longContext, ...base }: ModelPrice,
  promptTier: number
): TokenRates => (longContext && promptTier >= longContext.aboveInputTokens ? longContext : base);

/**
 * Prices token usage in USD. Cache reads and writes are part of `inputTokens` and must not exceed
 * it, or this throws a `RangeError`; a model without a cache price is charged its input rate for them.
 */
export const estimateCostUsd = (
  { inputTokens, cachedTokens, cacheWriteTokens, outputTokens }: TokenUsage,
  { input, cachedInput, cacheWrite, output }: TokenRates
): number => {
  const uncached = inputTokens - cachedTokens - cacheWriteTokens;
  if (uncached < 0) {
    throw new RangeError(
      `Cache reads (${cachedTokens}) and writes (${cacheWriteTokens}) exceed input tokens (${inputTokens})`
    );
  }
  return (
    (uncached * input +
      cachedTokens * (cachedInput ?? input) +
      cacheWriteTokens * (cacheWrite ?? input) +
      outputTokens * output) /
    TOKENS_PER_PRICE_UNIT
  );
};
