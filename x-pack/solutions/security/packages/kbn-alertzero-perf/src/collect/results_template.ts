/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Composable index template name and index pattern for the long-lived results store. */
export const RESULTS_INDEX_TEMPLATE_NAME = 'alertzero-perf-results';
export const RESULTS_INDEX_PATTERN = 'alertzero-perf-results*';

/**
 * Mappings for `collect` result rows. Strings become keywords; latency percentiles and
 * windows are typed so dashboards do not depend on dynamic mapping.
 */
export const RESULTS_INDEX_TEMPLATE = {
  index_patterns: [RESULTS_INDEX_PATTERN],
  priority: 500,
  _meta: {
    description: 'AlertZero perf runner results (kbn-alertzero-perf collect)',
  },
  template: {
    mappings: {
      dynamic_templates: [
        {
          strings_as_keyword: {
            match_mapping_type: 'string',
            mapping: { type: 'keyword', ignore_above: 1024 },
          },
        },
      ],
      properties: {
        '@timestamp': { type: 'date' },
        window_from: { type: 'date' },
        window_to: { type: 'date' },
        hour: { type: 'date' },
        error: { type: 'text' },
        p50: { type: 'double' },
        p95: { type: 'double' },
        p99: { type: 'double' },
        max_s: { type: 'double' },
        delay_p50: { type: 'double' },
        delay_p95: { type: 'double' },
        exec_p50: { type: 'double' },
        exec_p95: { type: 'double' },
        exec_max: { type: 'double' },
        estimated_cost_usd: { type: 'double' },
        estimated_cost_per_alert_usd: { type: 'double' },
        estimated_cost_per_worker_run_usd: { type: 'double' },
        avg_prompt_tokens: { type: 'double' },
        price_input_per_1m: { type: 'double' },
        price_output_per_1m: { type: 'double' },
        price_cache_read_per_1m: { type: 'double' },
        price_cache_write_per_1m: { type: 'double' },
        price_catalog_fetched_at: { type: 'date' },
      },
    },
  },
} as const;
