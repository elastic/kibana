/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  getEisModelPrices,
  type EisModelPrices,
  type ModelPriceTable,
} from '@kbn/eis-model-pricing';
import {
  buildEstimatedCostQuery,
  ESTIMATED_COST_CACHE_READ_FIELD,
  ESTIMATED_COST_CACHE_WRITE_FIELD,
  parseEstimatedCostUsage,
  summarizeEstimatedCost,
  type EstimatedCostCacheColumns,
} from '@kbn/evals-common';
import type { Evaluator } from '../../types';
import { createTraceBasedEvaluator, type EsqlResponse } from './factory';
export const ESTIMATED_COST_EVALUATOR_NAME = 'Estimated Cost (USD)';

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

// ES|QL rejects a query naming a field no index maps, and these appear only once a provider
// reported them, so the query only sums the ones the cluster knows about.
const getCacheColumns = async (traceEsClient: EsClient): Promise<EstimatedCostCacheColumns> => {
  const { fields } = await traceEsClient.fieldCaps({
    index: 'traces-*',
    fields: [ESTIMATED_COST_CACHE_READ_FIELD, ESTIMATED_COST_CACHE_WRITE_FIELD],
    allow_no_indices: true,
    ignore_unavailable: true,
  });

  return {
    withCacheReads: Object.hasOwn(fields, ESTIMATED_COST_CACHE_READ_FIELD),
    withCacheWrites: Object.hasOwn(fields, ESTIMATED_COST_CACHE_WRITE_FIELD),
  };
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
        return buildEstimatedCostQuery(
          traceIds,
          await getCacheColumns(traceEsClient),
          prices.prices
        );
      },
      // A partial sum would understate the cost, so one unpriced model leaves the trace unscored.
      isNotReported: (response) =>
        summarizeEstimatedCost(parseEstimatedCostUsage(response, table())).costUsd === null,
      extractResult: (response) =>
        summarizeEstimatedCost(parseEstimatedCostUsage(response, table())).costUsd ?? 0,
      // Missing rounds go through the retry path and end as potentially incomplete. A round with
      // no token-reporting LLM span is never covered, so it also ends there.
      isResultValid: (result, { response, traceIds }) =>
        result !== null && result > 0 && coversEveryTrace(response, traceIds),
      describeResult: (response) => {
        const usages = parseEstimatedCostUsage(response, table());
        const { explanation } = summarizeEstimatedCost(usages);

        return {
          explanation,
          metadata: { ...(prices && describePriceSource(prices)), models: usages },
        };
      },
    },
  });
}
