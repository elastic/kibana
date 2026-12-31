/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildMetricQueries, METRIC_ROW_KEYS } from './queries';

const window = { from: '2026-12-10T00:00:00.000Z', to: '2026-12-11T00:00:00Z' };

describe('buildMetricQueries', () => {
  it('gives every query a unique name', () => {
    const names = buildMetricQueries(window).map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('names the grouping columns of every query, so result ids leave measurements out', () => {
    for (const { name, esql } of buildMetricQueries(window)) {
      const byClause = esql.match(/ BY (.+)$/m)?.[1] ?? '';
      const grouped = byClause.split(/,(?![^(]*\))/).map((part) => part.split('=')[0].trim());
      expect({ name, keys: METRIC_ROW_KEYS.get(name) }).toEqual({ name, keys: grouped });
    }
  });

  it('limits every query to the run window', () => {
    for (const { name, esql } of buildMetricQueries(window)) {
      expect({ name, hasFrom: esql.includes(`"${window.from}"`) }).toEqual({ name, hasFrom: true });
      expect({ name, hasTo: esql.includes(`"${window.to}"`) }).toEqual({ name, hasTo: true });
    }
  });

  it('includes token usage per feature and model', () => {
    const tokenUsage = buildMetricQueries(window).find(
      ({ name }) => name === 'token_usage_by_feature'
    );
    expect(tokenUsage?.esql).toContain('FROM .kibana-inference-token-usage');
    expect(tokenUsage?.esql).toContain('BY feature_id = inference.feature_id');
    expect(tokenUsage?.esql).toContain('thinking_tokens = SUM(token_usage.thinking_tokens)');
    expect(tokenUsage?.esql).toContain('cache_write_tokens = SUM(token_usage.cache_write_tokens)');
  });

  it('counts cancelled and running workflow executions explicitly', () => {
    const workflowRuns = buildMetricQueries(window).find(({ name }) => name === 'workflow_runs');
    expect(workflowRuns?.esql).toContain('cancelled = COUNT(*) WHERE status == "cancelled"');
    expect(workflowRuns?.esql).toContain('running = COUNT(*) WHERE status == "running"');
  });

  it('rejects window bounds that are not UTC ISO timestamps', () => {
    expect(() => buildMetricQueries({ ...window, to: 'now" OR true' })).toThrow(
      'Window bounds must be UTC ISO timestamps'
    );
  });
});
