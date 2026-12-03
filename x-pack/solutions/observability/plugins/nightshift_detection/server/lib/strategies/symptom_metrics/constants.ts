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
} as const;
