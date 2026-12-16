/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildEstimatedCostQuery,
  describeEstimatedCostPriceSource,
  getEstimatedCostColumns,
  parseEstimatedCostUsage,
  summarizeEstimatedCost,
} from '@kbn/evals-common';
import { hasRootSpan } from '../evidence/evidence_service';
import { createTraceAccessor } from '../trace_accessor';
import type { EvaluatorDefinition, EvaluatorResult } from '../types';
import { createEisPriceLoader, type EisPriceLoader } from './eis_price_loader';
import { requireTrace } from './require_trace';

const ESTIMATED_COST_EVALUATOR_NAME = 'estimated_cost_usd';

const costUnavailable = (explanation: string): EvaluatorResult => ({
  scores: [{ name: ESTIMATED_COST_EVALUATOR_NAME, label: 'unavailable', explanation }],
});

/**
 * Uses the same query, pricing logic and price source as the `@kbn/evals` cost evaluator: the
 * live EIS catalog, or the bundled snapshot when it cannot be read. Grades the one trace the
 * route reads.
 */
export const createEstimatedCostEvaluatorDef = ({
  loadPrices,
}: {
  loadPrices: EisPriceLoader;
}): EvaluatorDefinition => ({
  name: ESTIMATED_COST_EVALUATOR_NAME,
  version: '1.0.0',
  kind: 'code',
  origin: 'built_in',
  direction: 'minimize',
  description:
    'Returns the estimated USD cost of the LLM calls in the trace, at Elastic Inference Service list prices.',
  async evaluate({ trace, traceReadiness, log }) {
    const { traceId, esClient } = requireTrace(trace, ESTIMATED_COST_EVALUATOR_NAME);
    // Readiness also waits for the response text, which a finished trace may lack, so only a
    // missing root span means spans, and their cost, may still be arriving.
    if (
      traceReadiness === 'best_effort' &&
      !(await hasRootSpan(createTraceAccessor({ traceId, esClient })))
    ) {
      return costUnavailable(
        `Trace ${traceId} did not finish indexing in time, so its cost may be incomplete`
      );
    }

    const columns = await getEstimatedCostColumns(esClient);
    if (columns.unmappedUsageFields.length > 0) {
      return costUnavailable(
        `No traces index maps ${columns.unmappedUsageFields.join(', ')}, so token usage cannot be read`
      );
    }

    // Loaded once per evaluation, so the query and the pricing use the same table.
    const prices = await loadPrices(log);
    const response = await esClient.esql.query({
      query: buildEstimatedCostQuery([traceId], columns, prices.prices),
    });
    // A failed shard can drop spans, and their cost with them.
    if (response.is_partial) {
      throw new Error(`The cost query for trace ${traceId} returned partial results`);
    }

    const usages = parseEstimatedCostUsage(response, prices.prices);
    if (usages.length === 0) {
      return costUnavailable(`Trace ${traceId} has no spans that report token usage`);
    }

    // A partial sum would understate the cost, so one unpriced model leaves the trace unscored.
    const { costUsd, explanation } = summarizeEstimatedCost(usages);
    const metadata = { ...describeEstimatedCostPriceSource(prices), models: usages };
    return {
      scores: [
        costUsd === null
          ? { name: ESTIMATED_COST_EVALUATOR_NAME, label: 'unavailable', explanation, metadata }
          : { name: ESTIMATED_COST_EVALUATOR_NAME, score: costUsd, explanation, metadata },
      ],
    };
  },
});

export const estimatedCostEvaluatorDef = createEstimatedCostEvaluatorDef({
  loadPrices: createEisPriceLoader(),
});
