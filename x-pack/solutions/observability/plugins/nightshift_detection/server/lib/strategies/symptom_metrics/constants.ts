/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Prototype id; Detection adopts or rewrites the strategy (elastic/nightshift-program#2112). */
export const SYMPTOM_METRICS_STRATEGY_ID = 'symptom_metrics';

/**
 * The strategy's own settings. Not Known failures' settings, so tuning one never moves the other.
 * Values mirrored from the health check issues are marked; nothing here is tuned on scored data.
 */
export const SYMPTOM_METRICS_SETTINGS = {
  /** Rule cadence and window, as #2098 proposes for the health checks rule: every minute, 4 minutes back. */
  rule_every_minutes: 1,
  rule_window_minutes: 4,
  /** Most columns one rule query carries before the compiler splits the group. */
  max_columns_per_rule: 60,
  /** Rows an Alerting v2 rule returns per run at most (alerting_v2 rule executor README). */
  max_rows_per_run: 1000,
  /** Minutes of history every check compares with. */
  normal_minutes: 60,
  /** Mirrored from #2099 (error ratio): binomial tail, minimum errors, minimum effect, floor, pool. */
  error_p_value: 1e-4,
  min_errors: 5,
  min_error_effect: 0.02,
  normal_error_floor: 0.001,
  error_pool_minutes: 5,
  /** Mirrored from #2100 (latency): p95 needs 100 samples; trigger is twice the hourly median. */
  min_p95_samples: 100,
  latency_trigger_factor: 2,
  /** Mirrored from #2101 (silence). */
  silence_min_history_minutes: 30,
  silence_min_presence: 0.9,
  silence_drop: 0.9,
  silence_p_value: 1e-4,
  silence_max_window_minutes: 3,
  min_source_services: 3,
  source_silence_share: 0.5,
  /** The strategy's own band for classes the health checks do not cover (saturation, availability). */
  band_min_history_minutes: 30,
  band_z: 4,
  band_ratio_floor: 0.05,
  band_relative_floor: 0.2,
  /** 2 unusual minutes within 3, as Known failures opens (KNOWN_FAILURES_SETTINGS); held in 2 of 3. */
  hold_minutes: 3,
  hold_needed: 2,
  /** Role per symptom class. Supporting for every class by default (round 3 decision, 2026-12-03). */
  role: {
    errors: 'supporting',
    latency: 'supporting',
    traffic: 'supporting',
    saturation: 'supporting',
    availability: 'supporting',
  },
} as const;
