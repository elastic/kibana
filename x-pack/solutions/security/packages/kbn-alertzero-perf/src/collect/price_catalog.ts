/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Public Elastic Cloud list-price catalog (no auth). */
export const PRICE_CATALOG_URL = 'https://cloud.elastic.co/api/v1/prices/base_prices';

/** Prefer the global SKU family; serverless / cloud_connect rates match. */
const SKU_PREFIX = 'global.inference-chat-';

const TOKENS_PER_MILLION = 1_000_000;

export interface TokenRates {
  /** USD per 1M uncached input tokens. */
  input: number;
  /** USD per 1M cache-read tokens; falls back to `input` when null. */
  cacheRead: number | null;
  /**
   * USD per 1M cache-write tokens. Prefer the 5m Anthropic row when both 5m and 1h
   * exist (Agent Builder / AZ cache TTL). Falls back to `input` when null.
   */
  cacheWrite: number | null;
  /** USD per 1M output tokens (thinking tokens are billed as output). */
  output: number;
}

export interface ModelPrice extends TokenRates {
  /** Upper context-tier rates when the catalog splits on prompt size. */
  longContext?: TokenRates & { aboveInputTokens: number };
}

export interface PriceCatalog {
  prices: ReadonlyMap<string, ModelPrice>;
  fetchedAt: string;
  sourceUrl: string;
}

type CatalogOperation = 'input' | 'output' | 'cache-read' | 'cache-write' | 'cache-write-5m';

interface CatalogRow {
  modelId: string;
  operation: CatalogOperation;
  amount: number;
  startMs: number;
  /** Null = flat (no tier). Else the exclusive lower bound of the upper tier, e.g. 200_000. */
  aboveInputTokens: number | null;
  /** True when this row is the lower (or only) tier. */
  isLowerOrFlat: boolean;
}

const OPERATION_MARKERS: Array<{ marker: string; operation: CatalogOperation }> = [
  { marker: 'cache-write-5m_', operation: 'cache-write-5m' },
  { marker: 'cache-write-1h_', operation: 'cache-write' },
  { marker: 'cache-write_', operation: 'cache-write' },
  { marker: 'cache-read_', operation: 'cache-read' },
  { marker: 'input_', operation: 'input' },
  { marker: 'output_', operation: 'output' },
];

/** `openai-gpt-5.6-sol` and `openai-gpt-5-6-sol` both normalize to dashed form. */
export const normalizeModelId = (modelId: string): string =>
  modelId.trim().toLowerCase().replace(/^eis-/, '').replace(/\./g, '-');

const parseTieruffix = (
  rest: string
): { modelId: string; aboveInputTokens: number | null; isLowerOrFlat: boolean } => {
  // Catalog id suffixes: `_0-200k` / `_200k-inf`, `_0-272k` / `_272k-inf`.
  const upper = rest.match(/^(.*)_(\d+)k-inf$/);
  if (upper) {
    return {
      modelId: upper[1],
      aboveInputTokens: Number(upper[2]) * 1000,
      isLowerOrFlat: false,
    };
  }
  const lower = rest.match(/^(.*)_0-(\d+)k$/);
  if (lower) {
    return {
      modelId: lower[1],
      aboveInputTokens: Number(lower[2]) * 1000,
      isLowerOrFlat: true,
    };
  }
  return { modelId: rest, aboveInputTokens: null, isLowerOrFlat: true };
};

const parseCatalogId = (id: string): Omit<CatalogRow, 'amount' | 'startMs'> | null => {
  if (!id.startsWith(SKU_PREFIX)) return null;
  const after = id.slice(SKU_PREFIX.length);
  const matched = OPERATION_MARKERS.find(({ marker }) => after.startsWith(marker));
  if (!matched) return null;
  const rest = after.slice(matched.marker.length);
  const { modelId, aboveInputTokens, isLowerOrFlat } = parseTieruffix(rest);
  if (!modelId) return null;
  return { modelId, operation: matched.operation, aboveInputTokens, isLowerOrFlat };
};

type TierKey = 'base' | 'long';

interface OpAmount {
  amount: number;
  startMs: number;
}

interface ModelOps {
  base: Map<CatalogOperation, OpAmount>;
  long: Map<CatalogOperation, OpAmount>;
  longAboveInputTokens?: number;
}

const toTokenRates = (ops: Map<CatalogOperation, OpAmount>): TokenRates | null => {
  const input = ops.get('input')?.amount;
  const output = ops.get('output')?.amount;
  if (input == null || output == null) return null;
  return {
    input,
    output,
    cacheRead: ops.get('cache-read')?.amount ?? null,
    // Prefer Anthropic 5m write when present; else generic cache-write.
    cacheWrite: ops.get('cache-write-5m')?.amount ?? ops.get('cache-write')?.amount ?? null,
  };
};

const putLatest = (
  ops: Map<CatalogOperation, OpAmount>,
  operation: CatalogOperation,
  amount: number,
  startMs: number
): void => {
  const existing = ops.get(operation);
  if (!existing || startMs >= existing.startMs) {
    ops.set(operation, { amount, startMs });
  }
};

/**
 * Builds a model → rates map from a `base_prices` JSON array. Tiered models keep the lower
 * tier as the base rates and the upper tier as `longContext`, so a bare model id never prices
 * at $0 when only tiered PLIs exist. Each operation keeps its own latest `start` row so a
 * newer input PLI does not wipe an older output rate.
 */
const isActiveChatRow = (
  raw: unknown
): raw is {
  id: string;
  unit_amount: number;
  start: string;
  end: string | null;
  product_type: string;
  unit: string;
} => {
  if (!raw || typeof raw !== 'object') return false;
  const row = raw as Record<string, unknown>;
  return (
    row.product_type === 'inference' &&
    row.unit === '1M Token' &&
    (row.end == null || row.end === '') &&
    typeof row.id === 'string' &&
    typeof row.unit_amount === 'number' &&
    typeof row.start === 'string'
  );
};

const ingestCatalogRow = (byModel: Map<string, ModelOps>, raw: unknown): void => {
  if (!isActiveChatRow(raw)) return;
  const parsed = parseCatalogId(raw.id);
  if (!parsed) return;
  const startMs = Date.parse(raw.start);
  if (Number.isNaN(startMs)) return;

  let model = byModel.get(parsed.modelId);
  if (!model) {
    model = { base: new Map(), long: new Map() };
    byModel.set(parsed.modelId, model);
  }

  const tier: TierKey = parsed.aboveInputTokens != null && !parsed.isLowerOrFlat ? 'long' : 'base';
  if (tier === 'long' && parsed.aboveInputTokens != null) {
    model.longAboveInputTokens = parsed.aboveInputTokens;
  } else if (
    tier === 'base' &&
    parsed.aboveInputTokens != null &&
    model.longAboveInputTokens == null
  ) {
    // Lower-tier rows also carry the threshold used by the matching upper tier.
    model.longAboveInputTokens = parsed.aboveInputTokens;
  }
  putLatest(model[tier], parsed.operation, raw.unit_amount, startMs);
};

export const buildPriceMap = (rows: unknown[]): Map<string, ModelPrice> => {
  const byModel = new Map<string, ModelOps>();
  for (const raw of rows) {
    ingestCatalogRow(byModel, raw);
  }

  const prices = new Map<string, ModelPrice>();
  for (const [modelId, model] of byModel) {
    const base = toTokenRates(model.base);
    if (base) {
      const price: ModelPrice = { ...base };
      const long = toTokenRates(model.long);
      if (long && model.longAboveInputTokens != null) {
        price.longContext = {
          ...long,
          aboveInputTokens: model.longAboveInputTokens,
        };
      }
      prices.set(modelId, price);
    }
  }
  return prices;
};

/** Fetches the public catalog and returns a price map keyed by normalized EIS model id. */
export const fetchPriceCatalog = async ({
  fetchFn = fetch,
  url = PRICE_CATALOG_URL,
  now = () => new Date(),
}: {
  fetchFn?: typeof fetch;
  url?: string;
  now?: () => Date;
} = {}): Promise<PriceCatalog> => {
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`Fetching price catalog failed with ${response.status}`);
  }
  const rows = (await response.json()) as unknown[];
  if (!Array.isArray(rows)) {
    throw new Error('Price catalog response was not an array');
  }
  return {
    prices: buildPriceMap(rows),
    fetchedAt: now().toISOString(),
    sourceUrl: url,
  };
};

export const getModelPrice = (
  prices: ReadonlyMap<string, ModelPrice>,
  modelId: string
): ModelPrice | undefined => prices.get(normalizeModelId(modelId));

/** Picks base vs long-context rates from average (or known) prompt size. */
export const getTokenRates = (price: ModelPrice, promptTokens: number): TokenRates => {
  const { longContext, ...base } = price;
  if (longContext && promptTokens >= longContext.aboveInputTokens) {
    const { aboveInputTokens: _above, ...rates } = longContext;
    return rates;
  }
  return base;
};

export const estimateCostUsd = ({
  promptTokens,
  completionTokens,
  thinkingTokens = 0,
  cachedTokens = 0,
  cacheWriteTokens = 0,
  rates,
}: {
  promptTokens: number;
  completionTokens: number;
  thinkingTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  rates: TokenRates;
}): number => {
  const cached = Math.max(0, cachedTokens);
  const writes = Math.max(0, cacheWriteTokens);
  const uncached = Math.max(0, promptTokens - cached - writes);
  const outputTokens = completionTokens + Math.max(0, thinkingTokens);
  return (
    (uncached * rates.input +
      cached * (rates.cacheRead ?? rates.input) +
      writes * (rates.cacheWrite ?? rates.input) +
      outputTokens * rates.output) /
    TOKENS_PER_MILLION
  );
};
