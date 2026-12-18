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

// Two polynomial hashes with prime moduli below 2^26, so every product stays exact in a double.
const HASH_MODULI = [67_108_859, 67_108_837] as const;
const HASH_BASE = 257;

/** JSON with object keys sorted, so equal tables serialize identically whatever their key order. */
const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

/**
 * A short fingerprint of a price table's contents, the same for equal prices whether they came
 * from the live catalog or the snapshot, so costs priced alike can be told apart from costs
 * priced with different rates.
 */
export const getPriceTableVersion = (prices: ModelPriceTable): string => {
  const text = stableStringify(prices);
  return HASH_MODULI.map((modulus) => {
    let hash = 0;
    for (let index = 0; index < text.length; index++) {
      hash = (hash * HASH_BASE + text.charCodeAt(index)) % modulus;
    }
    return hash.toString(16).padStart(7, '0');
  }).join('');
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
  { longContext, effectiveFrom, ...base }: ModelPrice,
  promptTier: number
): TokenRates => {
  if (longContext && promptTier >= longContext.aboveInputTokens) {
    const { aboveInputTokens, effectiveFrom: longContextEffectiveFrom, ...rates } = longContext;
    return rates;
  }
  return base;
};

/** When the rates `getTokenRates` picks for `promptTier` took effect. */
export const getRatesEffectiveFrom = (
  { longContext, effectiveFrom }: ModelPrice,
  promptTier: number
): string | undefined =>
  longContext && promptTier >= longContext.aboveInputTokens
    ? longContext.effectiveFrom
    : effectiveFrom;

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
