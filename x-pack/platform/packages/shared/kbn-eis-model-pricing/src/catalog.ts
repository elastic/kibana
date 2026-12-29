/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ModelPrice, ModelPriceTable, TokenRates } from './types';

/** Public Elastic Cloud price catalog that lists EIS model prices. */
export const EIS_PRICE_CATALOG_URL = 'https://cloud.elastic.co/api/v1/prices/base_prices';

/** Upper bound on catalog rows read, so a malformed catalog cannot exhaust memory. */
export const MAX_CATALOG_ROWS = 20_000;

/** Prices in the table are USD per this many tokens, whatever unit a catalog row uses. */
const TOKENS_PER_PRICE = 1_000_000;
const MAX_ID_LENGTH = 512;
const MAX_UNIT_LENGTH = 32;
/** A catalog `unit` counting tokens, such as `1M Token`, `1K Token` or `1000 Tokens`. */
const TOKEN_UNIT = /^(\d+(?:\.\d+)?)\s*([KM]?)\s+Tokens?$/i;
const UNIT_MULTIPLIERS: Record<string, number> = { '': 1, K: 1_000, M: 1_000_000 };
const MAX_DATE_LENGTH = 64;

/**
 * EIS chat completion rows: `global.inference-chat-<operation>_<model>`, with a
 * `_<from>-<to>` suffix (`_0-272k`, `_272k-inf`) on models priced by prompt size.
 */
const CHAT_ROW_ID =
  /^global\.inference-chat-(input|output|cache-read|cache-write|cache-write-5m|cache-write-1h)_([a-z0-9-]+?)(?:_(\d+)k?-(\d+k|inf))?$/;

type Operation = 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'cacheWrite1h';

const OPERATIONS: Record<string, Operation> = {
  input: 'input',
  output: 'output',
  'cache-read': 'cacheRead',
  // OpenAI and gp-llm models list a single cache-write price; Anthropic lists one per TTL.
  'cache-write': 'cacheWrite',
  'cache-write-5m': 'cacheWrite',
  'cache-write-1h': 'cacheWrite1h',
};

const RATE_OPERATIONS: readonly Operation[] = [
  'input',
  'output',
  'cacheRead',
  'cacheWrite',
  'cacheWrite1h',
];

/** `lower` rows apply up to `threshold` prompt tokens, `upper` rows above it. */
type Tier = { kind: 'flat' } | { kind: 'lower' | 'upper'; threshold: number };

interface CatalogRow {
  modelKey: string;
  operation: Operation;
  tier: Tier;
  amount: number;
  startMs: number;
}

export interface ParseCatalogOptions {
  /** Only rows in effect at this time are read, the latest generation winning. */
  effectiveAt?: Date;
  /** Called for rows or models that are skipped, so callers can log them. */
  onWarning?: (message: string) => void;
}

export class PriceCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PriceCatalogError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseDate = (value: unknown): number | null => {
  if (typeof value !== 'string' || value.length > MAX_DATE_LENGTH) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

const parseTier = (from: string | undefined, to: string | undefined): Tier | null => {
  if (from === undefined || to === undefined) {
    return { kind: 'flat' };
  }
  if (from === '0' && to.endsWith('k')) {
    return toTier('lower', Number(to.slice(0, -1)) * 1000);
  }
  if (to === 'inf') {
    return toTier('upper', Number(from) * 1000);
  }
  return null;
};

/** A tier, unless its boundary is not a positive safe integer (it goes into every cost query). */
function toTier(kind: 'lower' | 'upper', threshold: number): Tier | null {
  return Number.isSafeInteger(threshold) && threshold > 0 ? { kind, threshold } : null;
}

/** How many tokens a catalog `unit` prices, or null when it is not a token count. */
const parseTokenUnit = (unit: unknown): number | null => {
  if (typeof unit !== 'string' || unit.length > MAX_UNIT_LENGTH) {
    return null;
  }
  const match = unit.trim().match(TOKEN_UNIT);
  if (!match) {
    return null;
  }
  const tokens = Number(match[1]) * UNIT_MULTIPLIERS[match[2].toUpperCase()];
  return tokens > 0 ? tokens : null;
};

const parseRow = (row: unknown, effectiveMs: number, warn: (message: string) => void) => {
  if (!isRecord(row) || row.product_type !== 'inference' || typeof row.id !== 'string') {
    return null;
  }
  if (row.id.length > MAX_ID_LENGTH) {
    return null;
  }
  const match = row.id.match(CHAT_ROW_ID);
  if (!match) {
    return null;
  }
  const [, operationName, modelKey, from, to] = match;
  const tier = parseTier(from, to);
  const startMs = parseDate(row.start);
  const endMs = row.end === null ? null : parseDate(row.end);
  const unitTokens = parseTokenUnit(row.unit);
  const unitAmount = row.unit_amount;
  if (
    tier === null ||
    startMs === null ||
    (row.end !== null && endMs === null) ||
    unitTokens === null ||
    typeof unitAmount !== 'number' ||
    !Number.isFinite(unitAmount) ||
    unitAmount < 0
  ) {
    warn(`Skipping catalog row "${row.id}": unexpected tier, dates, unit or amount`);
    return null;
  }
  if (startMs > effectiveMs || (endMs !== null && effectiveMs >= endMs)) {
    return null;
  }
  const amount = unitAmount * (TOKENS_PER_PRICE / unitTokens);
  // A finite price per token can still overflow once scaled to 1M tokens.
  if (!Number.isFinite(amount)) {
    warn(`Skipping catalog row "${row.id}": its price overflows per 1M tokens`);
    return null;
  }
  return { modelKey, operation: OPERATIONS[operationName], tier, amount, startMs };
};

/**
 * The latest row of each tier kind for one model and operation, so repricing one tier keeps the
 * other. A flat price and prompt-size tiers replace each other, so only the later of the two
 * stays: a superseded flat price never mixes with newer tiers. When the same tier is listed twice
 * with one start date (the same id, or `cache-write` next to `cache-write-5m`), the last row wins
 * with a warning.
 */
const latestByTier = (
  rows: CatalogRow[],
  onDuplicate: (tier: Tier['kind']) => void
): Map<Tier['kind'], CatalogRow> => {
  const latest = new Map<Tier['kind'], CatalogRow>();
  for (const row of rows) {
    const current = latest.get(row.tier.kind);
    if (current?.startMs === row.startMs) {
      onDuplicate(row.tier.kind);
    }
    if (!current || row.startMs >= current.startMs) {
      latest.set(row.tier.kind, row);
    }
  }
  const flat = latest.get('flat');
  if (flat) {
    // Tiers from before the flat price were replaced by it, even if a newer tier came later.
    for (const kind of ['lower', 'upper'] as const) {
      if ((latest.get(kind)?.startMs ?? Infinity) < flat.startMs) {
        latest.delete(kind);
      }
    }
    if ([...latest.values()].some(({ startMs }) => startMs > flat.startMs)) {
      latest.delete('flat');
    }
  }
  return latest;
};

type TierShape = 'flat' | 'tiered' | 'incomplete' | 'mixed';

const tierShape = (tiers: Map<Tier['kind'], CatalogRow>): TierShape => {
  const hasLower = tiers.has('lower');
  const hasUpper = tiers.has('upper');
  if (tiers.has('flat')) {
    return hasLower || hasUpper ? 'mixed' : 'flat';
  }
  return hasLower && hasUpper ? 'tiered' : 'incomplete';
};

const buildModelPrice = (
  modelKey: string,
  rows: CatalogRow[],
  warn: (message: string) => void
): ModelPrice | null => {
  const byOperation = new Map<Operation, Map<Tier['kind'], CatalogRow>>();
  for (const operation of new Set(rows.map((row) => row.operation))) {
    byOperation.set(
      operation,
      latestByTier(
        rows.filter((row) => row.operation === operation),
        (tier) =>
          warn(
            `Model "${modelKey}" lists more than one ${operation} price for its ${tier} tier; using the last one`
          )
      )
    );
  }

  const inputTiers = byOperation.get('input');
  const outputTiers = byOperation.get('output');
  if (!inputTiers || !outputTiers) {
    warn(`Skipping model "${modelKey}": the catalog lists no input or output price`);
    return null;
  }
  // A cache price may lack an upper tier, but input and output must both be flat or both
  // complete tier pairs, or large prompts would be charged the lower rates.
  const shape = tierShape(inputTiers);
  if (
    (shape !== 'flat' && shape !== 'tiered') ||
    tierShape(outputTiers) !== shape ||
    [...byOperation.values()].some((tiers) => tierShape(tiers) === 'mixed')
  ) {
    warn(
      `Skipping model "${modelKey}": its latest prices are neither flat nor complete prompt-size tiers`
    );
    return null;
  }

  const base = (operation: Operation) => {
    const tiers = byOperation.get(operation);
    return tiers?.get('flat') ?? tiers?.get('lower');
  };
  // A flat cache price on a tiered model applies to both tiers.
  const upper = (operation: Operation) => {
    const tiers = byOperation.get(operation);
    return tiers?.get('upper') ?? tiers?.get('flat');
  };

  const rates = (pick: (operation: Operation) => CatalogRow | undefined): TokenRates | null => {
    const inputRow = pick('input');
    const outputRow = pick('output');
    if (!inputRow || !outputRow) {
      return null;
    }
    const cacheWrite1h = pick('cacheWrite1h');
    return {
      input: inputRow.amount,
      cachedInput: pick('cacheRead')?.amount ?? null,
      cacheWrite: pick('cacheWrite')?.amount ?? null,
      ...(cacheWrite1h ? { cacheWrite1h: cacheWrite1h.amount } : {}),
      output: outputRow.amount,
    };
  };

  const baseRates = rates(base);
  if (!baseRates) {
    return null;
  }
  const latestRows = [...byOperation.values()].flatMap((tiers) => [...tiers.values()]);
  // Each tier's date covers only the rows its rates use, so repricing one tier leaves the
  // other's date alone.
  const effectiveFrom = (pick: (operation: Operation) => CatalogRow | undefined) =>
    new Date(Math.max(...RATE_OPERATIONS.flatMap((operation) => pick(operation)?.startMs ?? [])))
      .toISOString()
      .slice(0, 10);
  // Tiers can come from input and output, or only from cache prices on a model whose input and
  // output are flat; either way the model gets long-context rates at that boundary. A cache price
  // with only a lower tier has no upper rate, so large prompts are charged the input rate rather
  // than the lower tier's discount.
  const thresholds = new Set(
    latestRows.flatMap(({ tier }) => (tier.kind === 'flat' ? [] : [tier.threshold]))
  );
  const longContextRates = rates(upper);
  if (thresholds.size === 0 || !longContextRates) {
    return { ...baseRates, effectiveFrom: effectiveFrom(base) };
  }
  if (thresholds.size > 1) {
    warn(`Skipping model "${modelKey}": its prompt-size tiers use different thresholds`);
    return null;
  }
  const [threshold] = thresholds;
  return {
    ...baseRates,
    longContext: {
      aboveInputTokens: threshold,
      ...longContextRates,
      effectiveFrom: effectiveFrom(upper),
    },
    effectiveFrom: effectiveFrom(base),
  };
};

/**
 * Builds a model price table from the Elastic Cloud price catalog (`base_prices`), reading the
 * EIS chat completion rows in effect at `effectiveAt`. Models priced by prompt size get the
 * upper tier as `longContext`.
 */
export const parseEisPriceCatalog = (
  payload: unknown,
  { effectiveAt = new Date(), onWarning = () => {} }: ParseCatalogOptions = {}
): ModelPriceTable => {
  if (!Array.isArray(payload)) {
    throw new PriceCatalogError('The price catalog is not an array');
  }
  if (payload.length > MAX_CATALOG_ROWS) {
    throw new PriceCatalogError(`The price catalog has more than ${MAX_CATALOG_ROWS} rows`);
  }

  const rowsByModel = new Map<string, CatalogRow[]>();
  for (const raw of payload) {
    const row = parseRow(raw, effectiveAt.getTime(), onWarning);
    if (row) {
      rowsByModel.set(row.modelKey, [...(rowsByModel.get(row.modelKey) ?? []), row]);
    }
  }

  const prices: Record<string, ModelPrice> = {};
  for (const modelKey of [...rowsByModel.keys()].sort()) {
    const price = buildModelPrice(modelKey, rowsByModel.get(modelKey) ?? [], onWarning);
    if (price) {
      prices[modelKey] = price;
    }
  }
  if (Object.keys(prices).length === 0) {
    throw new PriceCatalogError('The price catalog lists no usable EIS chat models');
  }
  return prices;
};
