/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Id of the Kibana-wide token usage dashboard the inference plugin installs. */
export const TOKEN_USAGE_DASHBOARD_ID = 'kibana-inference-token-usage';

export interface TokenTotals {
  input_tokens: number;
  output_tokens: number;
  /** Subset of `input_tokens` served from the provider cache. */
  cached_tokens: number;
}

/** AI spend of the automation workflows attached to AI indices. */
export interface SpendTotals {
  tokens: TokenTotals;
  /** Estimated cost of the tokens that could be priced. */
  cost_usd: number;
  /** Tokens from models with no known price (custom connectors, self-hosted models). */
  unpriced_tokens: number;
}

export interface SpendPeriod {
  /** Inclusive start of the current calendar month (UTC). */
  start: string;
  /** Exclusive end of the current calendar month (UTC). */
  end: string;
}

export interface PricingInfo {
  source: 'elastic_price_catalog' | 'unavailable';
  fetched_at?: string;
  /** The catalog could not be refreshed and an older copy is in use. */
  stale?: boolean;
}

/** Spend of one automation workflow of an AI index. */
export interface WorkflowSpend {
  workflow_id: string;
  /** The workflow's name as read when the spend is loaded; the only name there is for a deleted workflow. */
  workflow_name?: string;
  /** The workflow is no longer attached to the AI index; its spend from while it was attached remains. */
  removed: boolean;
  spend: SpendTotals;
}

export interface AiIndexSpend {
  ai_index_id: string;
  period: SpendPeriod;
  pricing: PricingInfo;
  ai_index: SpendTotals;
  /** One entry per workflow that spent tokens in the period; adds up to `ai_index`. The response omits the ones the caller cannot read. */
  workflows: WorkflowSpend[];
}

/** Spend of the workflows the caller cannot read, folded into one row so the rows still add up. */
export interface OtherWorkflowsSpend {
  count: number;
  spend: SpendTotals;
}

export interface AiIndexSpendResponse extends AiIndexSpend {
  /** Set when the caller cannot read some of the workflows that spent tokens. */
  other_workflows?: OtherWorkflowsSpend;
  /** The current user can read the Kibana-wide token usage dashboard in this space. */
  token_usage_dashboard_readable: boolean;
}

export interface SpaceSpendResponse {
  period: SpendPeriod;
  pricing: PricingInfo;
  space: SpendTotals;
  ai_indices: Array<{ id: string; spend: SpendTotals }>;
}

/** The calendar month (UTC) containing `now`. */
export const getSpendPeriod = (now: Date): SpendPeriod => {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { start: start.toISOString(), end: end.toISOString() };
};
