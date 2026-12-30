/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** USD per 1M tokens for one model and prompt-size tier. */
export interface TokenRates {
  /** Uncached input tokens. */
  input: number;
  /** Cache-read input tokens; `null` when the catalog lists no cache-read price. */
  cachedInput: number | null;
  /**
   * Cache-write input tokens at the default (5 minute) TTL, the one Agent Builder requests;
   * `null` when the catalog lists no cache-write price.
   */
  cacheWrite: number | null;
  /** Cache-write input tokens at the 1 hour TTL, for models that price it separately. */
  cacheWrite1h?: number;
  output: number;
}

export interface ModelPrice extends TokenRates {
  /** Rates for requests whose prompt has more than `aboveInputTokens` input tokens. */
  longContext?: TokenRates & { aboveInputTokens: number; effectiveFrom?: string };
  /** Date (YYYY-MM-DD) the catalog's current base rates (below any prompt-size tier) took effect. */
  effectiveFrom?: string;
}

/** Model prices keyed by EIS model id with dots replaced by dashes (`openai-gpt-5-6-sol`). */
export type ModelPriceTable = Readonly<Record<string, ModelPrice>>;

export interface TokenUsage {
  /** Total input tokens, including cache reads and writes (Kibana inference `prompt` semantics). */
  inputTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}
