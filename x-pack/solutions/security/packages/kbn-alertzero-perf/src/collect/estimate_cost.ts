/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ResultDoc } from './collect';
import { estimateCostUsd, getModelPrice, getTokenRates, type PriceCatalog } from './price_catalog';

/** Mock LLM rows are a prompt-size / call-count signal; they are not list-price dollars. */
export const COST_ESTIMATE_PROMPT_SIZE_SIGNAL = 'prompt_size_signal';
/** Real EIS (or other priced model id) rows use Elastic list price. */
export const COST_ESTIMATE_LIST_PRICE_USD = 'list_price_usd';

/** Model id the runner's mock LLM connector reports. */
const MOCK_LLM_MODEL_ID = 'mock-llm';

const asNumber = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/**
 * Adds list-price fields to `token_usage_by_feature` rows and a summary row with per-alert and
 * per-Worker-run normalisation. Rows are priced by their own model, so mock LLM rows are a
 * `prompt_size_signal` while real-model calls in a mock run (ones the mock connector doesn't
 * serve) still get list price. A mock run's summary reports that real-model spend but no
 * per-alert or per-Worker-run cost, since it isn't the cost of the run.
 */
export const enrichDocsWithEstimatedCost = ({
  docs,
  labels,
  catalog,
  llmMode,
}: {
  docs: ResultDoc[];
  labels: ResultDoc;
  catalog: PriceCatalog;
  llmMode: 'mock' | 'eis';
}): ResultDoc[] => {
  const isMock = llmMode === 'mock';
  const catalogLabels = {
    price_catalog_fetched_at: catalog.fetchedAt,
    price_catalog_url: catalog.sourceUrl,
  };

  let priceableCost = 0;
  let priceableTokens = 0;
  let unpricedTokens = 0;
  let unpricedRows = 0;

  const enriched = docs.map((doc) => {
    if (doc.metric !== 'token_usage_by_feature') {
      return doc;
    }

    const promptTokens = asNumber(doc.prompt_tokens);
    const completionTokens = asNumber(doc.completion_tokens);
    const thinkingTokens = asNumber(doc.thinking_tokens);
    const cachedTokens = asNumber(doc.cached_tokens);
    const cacheWriteTokens = asNumber(doc.cache_write_tokens);
    const calls = asNumber(doc.calls);
    const totalTokens =
      asNumber(doc.total_tokens) || promptTokens + completionTokens + thinkingTokens;
    const modelId = typeof doc.model_id === 'string' ? doc.model_id : '';

    const base = {
      ...doc,
      ...catalogLabels,
      cost_estimate_kind: COST_ESTIMATE_LIST_PRICE_USD,
      thinking_tokens: thinkingTokens,
      cache_write_tokens: cacheWriteTokens,
      cached_tokens: cachedTokens,
    };

    if (modelId === MOCK_LLM_MODEL_ID) {
      unpricedTokens += totalTokens;
      unpricedRows += 1;
      return {
        ...base,
        cost_estimate_kind: COST_ESTIMATE_PROMPT_SIZE_SIGNAL,
        estimated_cost_usd: null,
        cost_unpriced_reason: 'mock_llm',
        avg_prompt_tokens: calls > 0 ? promptTokens / calls : null,
      };
    }

    const price = getModelPrice(catalog.prices, modelId);
    if (!price) {
      unpricedTokens += totalTokens;
      unpricedRows += 1;
      return {
        ...base,
        estimated_cost_usd: null,
        cost_unpriced_reason: 'model_not_in_catalog',
        avg_prompt_tokens: calls > 0 ? promptTokens / calls : null,
      };
    }

    const avgPrompt = calls > 0 ? promptTokens / calls : promptTokens;
    const rates = getTokenRates(price, avgPrompt);
    const usedLongContext = Boolean(
      price.longContext && avgPrompt >= price.longContext.aboveInputTokens
    );
    const estimated = estimateCostUsd({
      promptTokens,
      completionTokens,
      thinkingTokens,
      cachedTokens,
      cacheWriteTokens,
      rates,
    });

    priceableCost += estimated;
    priceableTokens += totalTokens;

    return {
      ...base,
      estimated_cost_usd: estimated,
      cost_unpriced_reason: null,
      avg_prompt_tokens: avgPrompt,
      price_tier: usedLongContext ? 'long_context' : 'standard',
      price_input_per_1m: rates.input,
      price_output_per_1m: rates.output,
      price_cache_read_per_1m: rates.cacheRead,
      price_cache_write_per_1m: rates.cacheWrite,
    };
  });

  const alerts = docs
    .filter((doc) => doc.metric === 'alerts_per_hour')
    .reduce((sum, doc) => sum + asNumber(doc.alerts), 0);

  // A Worker's own workflow is `<worker id>-<space id>`, and the runner uses the default space. The
  // child workflows a Worker starts, such as Triage batches and alert analysis, are not Worker runs.
  const workerWorkflowIds = new Set(
    (Array.isArray(labels.workers) ? labels.workers : []).map((workerId) => `${workerId}-default`)
  );
  const workerRunsCompleted = docs
    .filter(
      (doc) =>
        doc.metric === 'workflow_runs' &&
        typeof doc.workflowId === 'string' &&
        workerWorkflowIds.has(doc.workflowId)
    )
    .reduce((sum, doc) => sum + asNumber(doc.completed), 0);

  enriched.push({
    ...labels,
    ...catalogLabels,
    cost_estimate_kind: isMock ? COST_ESTIMATE_PROMPT_SIZE_SIGNAL : COST_ESTIMATE_LIST_PRICE_USD,
    metric: 'estimated_cost_summary',
    estimated_cost_usd: priceableCost,
    priceable_tokens: priceableTokens,
    unpriced_tokens: unpricedTokens,
    unpriced_token_rows: unpricedRows,
    alerts,
    worker_runs_completed: workerRunsCompleted,
    estimated_cost_per_alert_usd: !isMock && alerts > 0 ? priceableCost / alerts : null,
    estimated_cost_per_worker_run_usd:
      !isMock && workerRunsCompleted > 0 ? priceableCost / workerRunsCompleted : null,
    cost_unpriced_reason: isMock ? 'mock_llm' : unpricedRows > 0 ? 'partial' : null,
  });

  return enriched;
};
