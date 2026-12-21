/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  estimateCostUsd,
  getEisModelPrices,
  getLongContextThresholds,
  getModelPrice,
  getRatesEffectiveFrom,
  getTokenRates,
  type EisModelPrices,
  type ModelPriceTable,
  type TokenRates,
  type TokenUsage,
} from '@kbn/eis-model-pricing';
import type { Evaluator } from '../../types';
import { createTraceBasedEvaluator, traceIdCondition, type EsqlResponse } from './factory';
export const ESTIMATED_COST_EVALUATOR_NAME = 'Estimated Cost (USD)';

const UNKNOWN_MODEL = 'unknown';

const CACHE_READ_FIELD = 'attributes.gen_ai.usage.cache_read.input_tokens';
const CACHE_WRITE_FIELD = 'attributes.gen_ai.usage.cache_write.input_tokens';

interface ModelUsage extends TokenUsage {
  model: string;
  promptTier: number;
  // False when the provider never reported cache reads, so all input is priced as uncached.
  cacheReported: boolean;
  // False when the provider never reported cache writes, so they are priced as uncached input.
  cacheWriteReported: boolean;
  costUsd: number | null;
  unpricedReason?: string;
  /** The USD per 1M token rates the cost used, so a cost change can be traced to a price change. */
  rates?: TokenRates;
  /** When the catalog's current prices for the model took effect. */
  priceEffectiveFrom?: string;
}

let processPrices: Promise<EisModelPrices> | undefined;

/**
 * The EIS price table for this process: the live catalog, fetched once and shared by every
 * example the process evaluates, or the bundled snapshot when the catalog cannot be read. Each
 * Playwright worker is its own process and fetches its own table; `priceTableVersion` on every
 * cost shows when two of them priced differently.
 */
export const loadProcessPrices = (log: ToolingLog): Promise<EisModelPrices> => {
  // The live catalog normally parses without warnings, so one means a model may go unpriced.
  processPrices ??= getEisModelPrices({
    onWarning: (message) => log.warning(`EIS price catalog: ${message}`),
  }).then((prices) => {
    if (prices.source === 'snapshot') {
      log.warning(
        `Could not read the EIS price catalog (${prices.error}); pricing with the ${prices.snapshotDate} snapshot`
      );
    } else {
      log.info(`Pricing with the live EIS price catalog (version ${prices.version})`);
    }
    return prices;
  });
  return processPrices;
};

interface CacheColumns {
  withCacheReads: boolean;
  withCacheWrites: boolean;
}

// ES|QL rejects a query naming a field no index maps, and these appear only once a provider
// reported them, so the query only sums the ones the cluster knows about.
const getCacheColumns = async (traceEsClient: EsClient): Promise<CacheColumns> => {
  const { fields } = await traceEsClient.fieldCaps({
    index: 'traces-*',
    fields: [CACHE_READ_FIELD, CACHE_WRITE_FIELD],
    allow_no_indices: true,
    ignore_unavailable: true,
  });

  return {
    withCacheReads: Object.hasOwn(fields, CACHE_READ_FIELD),
    withCacheWrites: Object.hasOwn(fields, CACHE_WRITE_FIELD),
  };
};

// Buckets each request by the largest tier boundary its prompt exceeds (0 below all of them).
// A prompt of exactly the boundary stays in the lower tier, matching the catalog's `<=272K` rows.
const buildPromptTierExpression = (thresholds: readonly number[]): string =>
  thresholds.length === 0
    ? '0'
    : `CASE(${thresholds
        .map((threshold) => `prompt_tokens > ${threshold}, ${threshold}`)
        .join(', ')}, 0)`;

const buildCostQuery = (
  traceIds: readonly string[],
  { withCacheReads, withCacheWrites }: CacheColumns,
  prices: ModelPriceTable
) => {
  const promptTierExpression = buildPromptTierExpression(getLongContextThresholds(prices));
  const cacheStats = [
    withCacheReads ? `cached_tokens = SUM(TO_LONG(${CACHE_READ_FIELD})),` : '',
    withCacheWrites ? `cache_write_tokens = SUM(TO_LONG(${CACHE_WRITE_FIELD})),` : '',
  ].join('\n');

  // TO_LONG resolves union types (integer vs long across trace index generations); the null
  // filter must run on the converted column, since a union-typed field can't be referenced
  // directly. The tracer writes "unknown" as the request model when it has no model id, so that
  // falls back too.
  return `FROM traces-*
        | WHERE ${traceIdCondition(traceIds)}
        | EVAL prompt_tokens = TO_LONG(attributes.gen_ai.usage.input_tokens)
        | WHERE prompt_tokens IS NOT NULL
        | STATS
        input_tokens = SUM(prompt_tokens),
        ${cacheStats}
        output_tokens = SUM(TO_LONG(attributes.gen_ai.usage.output_tokens)),
        trace_ids = VALUES(trace.id)
        BY model = CASE(
          attributes.gen_ai.request.model IS NULL OR attributes.gen_ai.request.model == "${UNKNOWN_MODEL}",
          attributes.gen_ai.response.model,
          attributes.gen_ai.request.model
        ),
        prompt_tier = ${promptTierExpression}`;
};

const priceUsage = (
  usage: TokenUsage,
  model: string,
  promptTier: number,
  prices: ModelPriceTable
): Pick<ModelUsage, 'costUsd' | 'unpricedReason' | 'rates' | 'priceEffectiveFrom'> => {
  const price = getModelPrice(model, prices);
  if (!price) {
    return { costUsd: null, unpricedReason: 'no EIS list price' };
  }
  const rates = getTokenRates(price, promptTier);
  const effectiveFrom = getRatesEffectiveFrom(price, promptTier);
  const priced = { rates, ...(effectiveFrom && { priceEffectiveFrom: effectiveFrom }) };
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

const parseTraceUsage = (
  { columns, values }: EsqlResponse,
  prices: ModelPriceTable
): ModelUsage[] => {
  const columnIndex = (name: string) => columns.findIndex((col) => col.name === name);
  const modelIdx = columnIndex('model');
  const tierIdx = columnIndex('prompt_tier');
  const inputIdx = columnIndex('input_tokens');
  // Absent when no span in the cluster ever reported cache reads or writes.
  const cachedIdx = columnIndex('cached_tokens');
  const cacheWriteIdx = columnIndex('cache_write_tokens');
  const outputIdx = columnIndex('output_tokens');

  return values.map((row): ModelUsage => {
    const model: string = row[modelIdx] ?? UNKNOWN_MODEL;
    const promptTier: number = row[tierIdx] ?? 0;
    const cachedTokens: number | null = cachedIdx >= 0 ? row[cachedIdx] : null;
    const cacheWriteTokens: number | null = cacheWriteIdx >= 0 ? row[cacheWriteIdx] : null;
    const usage: TokenUsage = {
      inputTokens: row[inputIdx],
      cachedTokens: cachedTokens ?? 0,
      cacheWriteTokens: cacheWriteTokens ?? 0,
      outputTokens: row[outputIdx] ?? 0,
    };

    return {
      model,
      promptTier,
      ...usage,
      cacheReported: cachedTokens != null,
      cacheWriteReported: cacheWriteTokens != null,
      ...priceUsage(usage, model, promptTier, prices),
    };
  });
};

/**
 * Whether token usage came back for every requested trace. A round exported last may not be
 * searchable yet, and its sum would otherwise pass as the whole task's cost.
 */
const coversEveryTrace = ({ columns, values }: EsqlResponse, traceIds: readonly string[]) => {
  const index = columns.findIndex(({ name }) => name === 'trace_ids');
  // VALUES returns a single value unwrapped and several as an array.
  const seen = new Set<string>(values.flatMap((row) => row[index] ?? []));
  return traceIds.every((traceId) => seen.has(traceId));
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
}: ModelUsage) => {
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

/** The rates a cost used, e.g. "at $3 input, $0.3 cached, $3.75 cache write, $15 output per 1M tokens". */
const describeRates = (
  { input, cachedInput, cacheWrite, output }: TokenRates,
  effectiveFrom: string | undefined
) => {
  const parts = [
    `$${input} input`,
    ...(cachedInput === null ? [] : [`$${cachedInput} cached`]),
    ...(cacheWrite === null ? [] : [`$${cacheWrite} cache write`]),
    `$${output} output`,
  ];
  const since = effectiveFrom ? `, prices since ${effectiveFrom}` : '';
  return `(at ${parts.join(', ')} per 1M tokens${since})`;
};

/** Where a cost's prices came from, recorded with every cost so price changes can be told apart. */
const describePriceSource = (prices: EisModelPrices) =>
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

export function createEstimatedCostEvaluator({
  traceEsClient,
  log,
  loadPrices = loadProcessPrices,
}: {
  traceEsClient: EsClient;
  log: ToolingLog;
  /** The price table to use; defaults to the live catalog, fetched once per process. */
  loadPrices?: (log: ToolingLog) => Promise<EisModelPrices>;
}): Evaluator {
  // Loaded once per evaluator, so concurrent evaluations build their query and price their usage
  // with the same table. Set by buildQuery, which runs before the response is parsed.
  let pricesLoad: Promise<EisModelPrices> | undefined;
  let prices: EisModelPrices | undefined;
  const table = (): ModelPriceTable => {
    if (!prices) {
      throw new Error('EIS prices are read before the cost query is built');
    }
    return prices.prices;
  };

  return createTraceBasedEvaluator({
    traceEsClient,
    log,
    config: {
      name: ESTIMATED_COST_EVALUATOR_NAME,
      direction: 'minimize',
      emptyResponseIsIncomplete: true,
      requiresEveryTrace: true,
      nullWhenIncomplete: true,
      // Sums every trace the task reported, so multi-round tasks are priced in full.
      buildQuery: async (_traceId, traceIds) => {
        pricesLoad ??= loadPrices(log);
        prices = await pricesLoad;
        return buildCostQuery(traceIds, await getCacheColumns(traceEsClient), prices.prices);
      },
      // A partial sum would understate the cost, so one unpriced model leaves the trace unscored.
      isNotReported: (response) =>
        parseTraceUsage(response, table()).some(({ costUsd }) => costUsd === null),
      extractResult: (response) =>
        parseTraceUsage(response, table()).reduce(
          (total, { costUsd }) => total + (costUsd ?? 0),
          0
        ),
      // Missing rounds go through the retry path and end as potentially incomplete. A round with
      // no token-reporting LLM span is never covered, so it also ends there.
      isResultValid: (result, { response, traceIds }) =>
        result !== null && result > 0 && coversEveryTrace(response, traceIds),
      describeResult: (response) => {
        const usages = parseTraceUsage(response, table());
        const unpriced = usages
          .filter(({ costUsd }) => costUsd === null)
          .map(({ model, unpricedReason }) => `${model} (${unpricedReason})`);
        const breakdown = usages.map(describeModelUsage).join('; ');

        return {
          explanation:
            unpriced.length > 0
              ? `Could not price ${unpriced.join(', ')}. ${breakdown}`
              : breakdown,
          metadata: { ...(prices && describePriceSource(prices)), models: usages },
        };
      },
    },
  });
}
