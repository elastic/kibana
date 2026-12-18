/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  estimateCostUsd,
  getLongContextThresholds,
  getModelPrice,
  getRatesEffectiveFrom,
  getTokenRates,
  type EisModelPrices,
  type ModelPriceTable,
  type TokenRates,
  type TokenUsage,
} from '@kbn/eis-model-pricing';
import { TRACES_INDEX_PATTERN } from '../constants';

const CACHE_READ_FIELD = 'attributes.gen_ai.usage.cache_read.input_tokens';
const CACHE_WRITE_FIELD = 'attributes.gen_ai.usage.cache_write.input_tokens';
const INPUT_TOKENS_FIELD = 'attributes.gen_ai.usage.input_tokens';
const OUTPUT_TOKENS_FIELD = 'attributes.gen_ai.usage.output_tokens';
const REQUEST_MODEL_FIELD = 'attributes.gen_ai.request.model';
const RESPONSE_MODEL_FIELD = 'attributes.gen_ai.response.model';

// The query always names these, so ES|QL rejects it when the cluster leaves any one unmapped.
const USAGE_FIELDS = [
  INPUT_TOKENS_FIELD,
  OUTPUT_TOKENS_FIELD,
  REQUEST_MODEL_FIELD,
  RESPONSE_MODEL_FIELD,
] as const;

const UNKNOWN_MODEL = 'unknown';

// Trace ids are interpolated into ES|QL, so only the OpenTelemetry hex form is accepted.
const TRACE_ID_PATTERN = /^[0-9a-f]{32}$/i;

/** Which cache token fields the cluster maps; ES|QL rejects a query naming an unmapped field. */
export interface EstimatedCostCacheColumns {
  withCacheReads: boolean;
  withCacheWrites: boolean;
}

export interface EstimatedCostColumns extends EstimatedCostCacheColumns {
  /** Fields the query needs that no `traces-*` index maps; the query fails while any are listed. */
  unmappedUsageFields: string[];
}

/** The field capabilities call both Elasticsearch clients (Kibana's and the standalone one) offer. */
export interface EstimatedCostFieldCapsClient {
  fieldCaps(params: {
    index: string;
    fields: string[];
    allow_no_indices: boolean;
    ignore_unavailable: boolean;
  }): Promise<{ fields: Record<string, unknown> }>;
}

/**
 * Reads which fields the cost query names are mapped. Cache fields appear only once a provider
 * reported them, so the query sums only those the cluster knows about.
 */
export const getEstimatedCostColumns = async (
  esClient: EstimatedCostFieldCapsClient
): Promise<EstimatedCostColumns> => {
  const { fields } = await esClient.fieldCaps({
    index: TRACES_INDEX_PATTERN,
    fields: [...USAGE_FIELDS, CACHE_READ_FIELD, CACHE_WRITE_FIELD],
    allow_no_indices: true,
    ignore_unavailable: true,
  });

  return {
    withCacheReads: Object.hasOwn(fields, CACHE_READ_FIELD),
    withCacheWrites: Object.hasOwn(fields, CACHE_WRITE_FIELD),
    unmappedUsageFields: USAGE_FIELDS.filter((field) => !Object.hasOwn(fields, field)),
  };
};

/** The part of an ES|QL response the cost query is parsed from. */
export interface EstimatedCostEsqlTable {
  columns: ReadonlyArray<{ name: string }>;
  values: ReadonlyArray<ReadonlyArray<unknown>>;
}

export interface EstimatedCostModelUsage extends TokenUsage {
  model: string;
  promptTier: number;
  /** False when the provider never reported cache reads, so all input is priced as uncached. */
  cacheReported: boolean;
  /** False when the provider never reported cache writes, so they are priced as uncached input. */
  cacheWriteReported: boolean;
  costUsd: number | null;
  unpricedReason?: string;
  /** Spans that reported token usage but no input tokens; present only when there are some. */
  spansWithoutInput?: number;
  /** The USD per 1M token rates the cost used, so a cost change can be traced to a price change. */
  rates?: TokenRates;
  /** When the catalog's current prices for the model took effect. */
  priceEffectiveFrom?: string;
}

export interface EstimatedCostSummary {
  /** `null` when any model is unpriced, since a partial sum would understate the cost. */
  costUsd: number | null;
  explanation: string;
}

/** An ES|QL condition matching any of `traceIds`. */
const traceIdCondition = (traceIds: readonly string[]): string =>
  traceIds.length === 1
    ? `trace.id == "${traceIds[0]}"`
    : `trace.id IN (${traceIds.map((traceId) => `"${traceId}"`).join(', ')})`;

// Buckets each request by the largest tier boundary its prompt exceeds (0 below all of them).
// A prompt of exactly the boundary stays in the lower tier, matching the catalog's `<=272K` rows.
const buildPromptTierExpression = (thresholds: readonly number[]): string =>
  thresholds.length === 0
    ? '0'
    : `CASE(${thresholds
        .map((threshold) => `prompt_tokens > ${threshold}, ${threshold}`)
        .join(', ')}, 0)`;

/**
 * Builds the ES|QL query summing the token usage of `traceIds` by model and prompt-size tier,
 * with the trace ids each row covers in `trace_ids`.
 */
export const buildEstimatedCostQuery = (
  traceIds: readonly string[],
  { withCacheReads, withCacheWrites }: EstimatedCostCacheColumns,
  prices: ModelPriceTable
): string => {
  if (traceIds.length === 0 || !traceIds.every((traceId) => TRACE_ID_PATTERN.test(traceId))) {
    throw new Error('Invalid trace id: must be a 32-character hex string');
  }

  const promptTierExpression = buildPromptTierExpression(getLongContextThresholds(prices));
  const spanUsageColumns = [
    { column: 'prompt_tokens', field: INPUT_TOKENS_FIELD },
    { column: 'completion_tokens', field: OUTPUT_TOKENS_FIELD },
    ...(withCacheReads ? [{ column: 'cache_reads', field: CACHE_READ_FIELD }] : []),
    ...(withCacheWrites ? [{ column: 'cache_writes', field: CACHE_WRITE_FIELD }] : []),
  ];
  const cacheStats = [
    withCacheReads ? 'cached_tokens = SUM(cache_reads),' : '',
    withCacheWrites ? 'cache_write_tokens = SUM(cache_writes),' : '',
  ].join('\n');

  // TO_LONG resolves union types (integer vs long across trace index generations); the null
  // filter must run on the converted columns, since a union-typed field can't be referenced
  // directly. Spans with usage but no input tokens are kept and counted, so they leave the
  // model unpriced instead of dropping out of the sum. The tracer writes "unknown" as the
  // request model when it has no model id, so that falls back too.
  return `FROM ${TRACES_INDEX_PATTERN}
        | WHERE ${traceIdCondition(traceIds)}
        | EVAL ${spanUsageColumns.map(({ column, field }) => `${column} = TO_LONG(${field})`).join(',\n          ')}
        | WHERE ${spanUsageColumns.map(({ column }) => `${column} IS NOT NULL`).join(' OR ')}
        | STATS
        input_tokens = SUM(prompt_tokens),
        ${cacheStats}
        output_tokens = SUM(completion_tokens),
        spans_without_input = SUM(CASE(prompt_tokens IS NULL, 1, 0)),
        trace_ids = VALUES(trace.id)
        BY model = CASE(
          ${REQUEST_MODEL_FIELD} IS NULL OR ${REQUEST_MODEL_FIELD} == "${UNKNOWN_MODEL}",
          ${RESPONSE_MODEL_FIELD},
          ${REQUEST_MODEL_FIELD}
        ),
        prompt_tier = ${promptTierExpression}`;
};

const priceUsage = (
  usage: TokenUsage,
  model: string,
  promptTier: number,
  spansWithoutInput: number,
  prices: ModelPriceTable
): Pick<EstimatedCostModelUsage, 'costUsd' | 'unpricedReason' | 'rates' | 'priceEffectiveFrom'> => {
  const price = getModelPrice(model, prices);
  if (!price) {
    return { costUsd: null, unpricedReason: 'no EIS list price' };
  }
  const rates = getTokenRates(price, promptTier);
  const effectiveFrom = getRatesEffectiveFrom(price, promptTier);
  const priced = { rates, ...(effectiveFrom && { priceEffectiveFrom: effectiveFrom }) };
  // Their input is unknown, and pricing it as zero would understate the cost.
  if (spansWithoutInput > 0) {
    return {
      ...priced,
      costUsd: null,
      unpricedReason: `${spansWithoutInput} ${
        spansWithoutInput === 1 ? 'span reports' : 'spans report'
      } token usage without input tokens`,
    };
  }
  // Input includes cache reads and writes, so more of them than input means inconsistent usage data.
  if (usage.cachedTokens + usage.cacheWriteTokens > usage.inputTokens) {
    return {
      ...priced,
      costUsd: null,
      unpricedReason: 'cache reads and writes exceed input tokens',
    };
  }
  return { ...priced, costUsd: estimateCostUsd(usage, rates) };
};

/** Prices each model and prompt tier row returned by {@link buildEstimatedCostQuery}. */
export const parseEstimatedCostUsage = (
  { columns, values }: EstimatedCostEsqlTable,
  prices: ModelPriceTable
): EstimatedCostModelUsage[] => {
  const columnIndex = (name: string) => columns.findIndex((col) => col.name === name);
  const modelIdx = columnIndex('model');
  const tierIdx = columnIndex('prompt_tier');
  const inputIdx = columnIndex('input_tokens');
  // Absent when no span in the cluster ever reported cache reads or writes.
  const cachedIdx = columnIndex('cached_tokens');
  const cacheWriteIdx = columnIndex('cache_write_tokens');
  const outputIdx = columnIndex('output_tokens');
  const withoutInputIdx = columnIndex('spans_without_input');

  const valueAt = (row: ReadonlyArray<unknown>, index: number): unknown =>
    index >= 0 ? (row[index] ?? null) : null;
  const numberAt = (row: ReadonlyArray<unknown>, index: number): number | null => {
    const value = valueAt(row, index);
    return typeof value === 'number' ? value : null;
  };

  return values.map((row): EstimatedCostModelUsage => {
    const modelValue = valueAt(row, modelIdx);
    const model = typeof modelValue === 'string' ? modelValue : UNKNOWN_MODEL;
    const promptTier = numberAt(row, tierIdx) ?? 0;
    const cachedTokens = numberAt(row, cachedIdx);
    const cacheWriteTokens = numberAt(row, cacheWriteIdx);
    const spansWithoutInput = numberAt(row, withoutInputIdx) ?? 0;
    const usage: TokenUsage = {
      inputTokens: numberAt(row, inputIdx) ?? 0,
      cachedTokens: cachedTokens ?? 0,
      cacheWriteTokens: cacheWriteTokens ?? 0,
      outputTokens: numberAt(row, outputIdx) ?? 0,
    };

    return {
      model,
      promptTier,
      ...usage,
      cacheReported: cachedTokens !== null,
      cacheWriteReported: cacheWriteTokens !== null,
      ...(spansWithoutInput > 0 && { spansWithoutInput }),
      ...priceUsage(usage, model, promptTier, spansWithoutInput, prices),
    };
  });
};

/** The rates a cost used, e.g. "at $3 input, $0.3 cached, $3.75 cache write, $15 output per 1M tokens". */
const describeRates = (
  { input, cachedInput, cacheWrite, output }: TokenRates,
  effectiveFrom: string | undefined
): string => {
  const parts = [
    `$${input} input`,
    ...(cachedInput === null ? [] : [`$${cachedInput} cached`]),
    ...(cacheWrite === null ? [] : [`$${cacheWrite} cache write`]),
    `$${output} output`,
  ];
  const since = effectiveFrom ? `, prices since ${effectiveFrom}` : '';
  return `(at ${parts.join(', ')} per 1M tokens${since})`;
};

const describeModelUsage = ({
  model,
  promptTier,
  inputTokens,
  cachedTokens,
  cacheReported,
  cacheWriteTokens,
  cacheWriteReported,
  outputTokens,
  costUsd,
  rates,
  priceEffectiveFrom,
}: EstimatedCostModelUsage): string => {
  const label = promptTier > 0 ? `${model} (prompts >${promptTier / 1000}k)` : model;
  const cacheReads = cacheReported ? `${cachedTokens} cached` : 'cache reads not reported';
  const cacheWrites = cacheWriteReported
    ? `${cacheWriteTokens} cache writes`
    : 'cache writes not reported';
  const cost = costUsd === null ? 'unpriced' : `$${costUsd.toFixed(4)}`;
  return `${label}: ${inputTokens} input (${cacheReads}, ${cacheWrites}), ${outputTokens} output tokens = ${cost}${
    rates ? ` ${describeRates(rates, priceEffectiveFrom)}` : ''
  }`;
};

// The `_evaluate` route's limit on a score's explanation (`EvaluateResultScore`).
const MAX_EXPLANATION_LENGTH = 8_192;
const TRUNCATION_NOTE = '… (truncated; metadata.models has the full breakdown)';

const capExplanation = (explanation: string): string =>
  explanation.length <= MAX_EXPLANATION_LENGTH
    ? explanation
    : `${explanation.slice(0, MAX_EXPLANATION_LENGTH - TRUNCATION_NOTE.length)}${TRUNCATION_NOTE}`;

/**
 * Totals the priced usage and explains it per model, capped at the route's explanation limit.
 */
export const summarizeEstimatedCost = (
  usages: readonly EstimatedCostModelUsage[]
): EstimatedCostSummary => {
  const unpriced = usages
    .filter(({ costUsd }) => costUsd === null)
    .map(({ model, unpricedReason }) => `${model} (${unpricedReason})`);
  const breakdown = usages.map(describeModelUsage).join('; ');

  return {
    costUsd:
      unpriced.length > 0 ? null : usages.reduce((total, { costUsd }) => total + (costUsd ?? 0), 0),
    explanation: capExplanation(
      unpriced.length > 0 ? `Could not price ${unpriced.join(', ')}. ${breakdown}` : breakdown
    ),
  };
};

/** Where a cost's prices came from, recorded with every cost so price changes can be told apart. */
export const describeEstimatedCostPriceSource = (
  prices: EisModelPrices
): { priceSource: EisModelPrices['source']; priceTableVersion: string; priceTableDate: string } =>
  prices.source === 'catalog'
    ? {
        priceSource: 'catalog',
        priceTableVersion: prices.version,
        priceTableDate: prices.fetchedAt,
      }
    : {
        priceSource: 'snapshot',
        priceTableVersion: prices.version,
        priceTableDate: prices.snapshotDate,
      };
