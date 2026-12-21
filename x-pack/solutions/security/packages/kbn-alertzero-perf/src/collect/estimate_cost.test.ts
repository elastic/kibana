/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { ResultDoc } from './collect';
import {
  COST_ESTIMATE_LIST_PRICE_USD,
  COST_ESTIMATE_PROMPT_SIZE_SIGNAL,
  enrichDocsWithEstimatedCost,
} from './estimate_cost';
import { buildPriceMap, type PriceCatalog } from './price_catalog';

const catalog: PriceCatalog = {
  prices: buildPriceMap(
    JSON.parse(
      readFileSync(resolve(__dirname, '__fixtures__/base_prices_sample.json'), 'utf8')
    ) as unknown[]
  ),
  fetchedAt: '2026-12-14T23:00:00.000Z',
  sourceUrl: 'https://cloud.elastic.co/api/v1/prices/base_prices',
};

const runLabels = {
  '@timestamp': '2026-12-14T23:00:00.000Z',
  run_id: 'az-perf-m0-eis-1',
  llm_mode: 'eis',
  window_from: '2026-12-14T22:00:00.000Z',
  window_to: '2026-12-14T23:00:00.000Z',
  workers: ['system-security-floor-alert-triage'],
};

describe('enrichDocsWithEstimatedCost', () => {
  it('prices EIS token rows and adds a per-alert and per-Worker-run summary, without child workflows', () => {
    const docs: ResultDoc[] = [
      {
        ...runLabels,
        metric: 'task_runs_by_type',
        task_type: 'workflow:run',
        runs: 40,
      },
      {
        ...runLabels,
        metric: 'token_usage_by_feature',
        feature_id: 'alertzero_alert_triage',
        model_id: 'openai-gpt-6-luna',
        calls: 1,
        prompt_tokens: 3074,
        completion_tokens: 155,
        total_tokens: 3311,
      },
      {
        ...runLabels,
        metric: 'alerts_per_hour',
        alerts: 10,
        hour: '2026-12-14T22:00:00.000Z',
      },
      {
        ...runLabels,
        metric: 'workflow_runs',
        workflowId: 'system-security-floor-alert-triage-default',
        completed: 2,
        runs: 2,
      },
      {
        ...runLabels,
        metric: 'workflow_runs',
        workflowId: 'system-security-floor-alert-triage-batch',
        completed: 5,
        runs: 5,
      },
    ];

    const enriched = enrichDocsWithEstimatedCost({
      docs,
      labels: runLabels,
      catalog,
      llmMode: 'eis',
    });
    const token = enriched.find((doc) => doc.metric === 'token_usage_by_feature')!;
    const summary = enriched.find((doc) => doc.metric === 'estimated_cost_summary')!;

    expect(token.cost_estimate_kind).toBe(COST_ESTIMATE_LIST_PRICE_USD);
    expect(token.estimated_cost_usd).toBeCloseTo((3074 * 0.15 + 155 * 0.7) / 1_000_000, 10);
    expect(token.price_tier).toBe('standard');
    expect(summary).toMatchObject(runLabels);
    expect(summary).not.toHaveProperty('task_type');
    expect(summary).not.toHaveProperty('runs');
    expect(summary.estimated_cost_usd).toBe(token.estimated_cost_usd);
    expect(summary.alerts).toBe(10);
    expect(summary.worker_runs_completed).toBe(2);
    expect(summary.estimated_cost_per_alert_usd).toBeCloseTo(
      (token.estimated_cost_usd as number) / 10,
      10
    );
    expect(summary.estimated_cost_per_worker_run_usd).toBeCloseTo(
      (token.estimated_cost_usd as number) / 2,
      10
    );
  });

  it('labels mock token rows as prompt-size signal only', () => {
    const docs: ResultDoc[] = [
      {
        ...runLabels,
        llm_mode: 'mock',
        metric: 'token_usage_by_feature',
        feature_id: 'alertzero_alert_triage',
        model_id: 'mock-llm',
        calls: 10,
        prompt_tokens: 1000,
        completion_tokens: 100,
        total_tokens: 1100,
      },
      { ...runLabels, metric: 'alerts_per_hour', alerts: 5 },
    ];

    const enriched = enrichDocsWithEstimatedCost({
      docs,
      labels: { ...runLabels, llm_mode: 'mock' },
      catalog,
      llmMode: 'mock',
    });
    const token = enriched.find((doc) => doc.metric === 'token_usage_by_feature')!;
    const summary = enriched.find((doc) => doc.metric === 'estimated_cost_summary')!;

    expect(token.cost_estimate_kind).toBe(COST_ESTIMATE_PROMPT_SIZE_SIGNAL);
    expect(token.estimated_cost_usd).toBeNull();
    expect(token.cost_unpriced_reason).toBe('mock_llm');
    expect(summary.cost_estimate_kind).toBe(COST_ESTIMATE_PROMPT_SIZE_SIGNAL);
    expect(summary.estimated_cost_usd).toBe(0);
    expect(summary.estimated_cost_per_alert_usd).toBeNull();
    expect(summary.unpriced_tokens).toBe(1100);
  });

  it('prices real-model rows in a mock run', () => {
    const docs: ResultDoc[] = [
      {
        ...runLabels,
        llm_mode: 'mock',
        metric: 'token_usage_by_feature',
        feature_id: 'alertzero_alert_triage',
        model_id: 'mock-llm',
        calls: 10,
        prompt_tokens: 1000,
        completion_tokens: 100,
        total_tokens: 1100,
      },
      {
        ...runLabels,
        llm_mode: 'mock',
        metric: 'token_usage_by_feature',
        feature_id: 'alertzero_fp_tp_analysis',
        model_id: 'openai-gpt-6-luna',
        calls: 1,
        prompt_tokens: 3074,
        completion_tokens: 155,
        total_tokens: 3229,
      },
      { ...runLabels, llm_mode: 'mock', metric: 'alerts_per_hour', alerts: 5 },
    ];

    const enriched = enrichDocsWithEstimatedCost({
      docs,
      labels: { ...runLabels, llm_mode: 'mock' },
      catalog,
      llmMode: 'mock',
    });
    const [mockRow, realRow] = enriched.filter((doc) => doc.metric === 'token_usage_by_feature');
    const summary = enriched.find((doc) => doc.metric === 'estimated_cost_summary')!;

    expect(mockRow.cost_unpriced_reason).toBe('mock_llm');
    expect(realRow.cost_estimate_kind).toBe(COST_ESTIMATE_LIST_PRICE_USD);
    expect(realRow.cost_unpriced_reason).toBeNull();
    expect(realRow.estimated_cost_usd).toBeCloseTo((3074 * 0.15 + 155 * 0.7) / 1_000_000, 10);
    expect(summary.cost_estimate_kind).toBe(COST_ESTIMATE_PROMPT_SIZE_SIGNAL);
    expect(summary.estimated_cost_usd).toBe(realRow.estimated_cost_usd);
    expect(summary.priceable_tokens).toBe(3229);
    expect(summary.unpriced_tokens).toBe(1100);
    expect(summary.estimated_cost_per_alert_usd).toBeNull();
    expect(summary.estimated_cost_per_worker_run_usd).toBeNull();
    expect(summary.cost_unpriced_reason).toBe('mock_llm');
  });
});
