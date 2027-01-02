/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Pure checks behind the approval spec, kept apart so they run without a stack. */

const MODEL_FP_TAG = 'az:model_fp';

/** `is_fp` of the sweep's screen query (`screen_rule_fp_rates` in `tuning_sweep.yaml`). */
export const isSweepFalsePositive = (alert: Record<string, unknown>): boolean => {
  const tags = alert['kibana.alert.workflow_tags'];
  return (
    (alert['kibana.alert.workflow_status'] === 'closed' &&
      alert['kibana.alert.workflow_reason'] === 'false_positive') ||
    (Array.isArray(tags) && tags.includes(MODEL_FP_TAG))
  );
};

/** Why `tag` has not landed on exactly the seeded alerts; undefined once it has. */
export const tagShortfall = (
  observed: string[][],
  tag: string,
  expectedCount: number
): string | undefined => {
  const tagged = observed.filter((alertTags) => alertTags.includes(tag)).length;
  if (tagged === expectedCount && observed.length === expectedCount) return undefined;
  return (
    `${tagged} of ${expectedCount} seeded alert(s) carried ${tag} ` +
    `(${observed.length} alert(s) found)`
  );
};

/** Compare the totals a review was started with to what the sweep should have counted. */
export const reviewTotalsMismatch = (
  inputs: Record<string, unknown> | undefined,
  expected: { total: number; fp: number }
): string | undefined => {
  const { total_alert_count: total, total_fp_count: fp } = inputs ?? {};
  if (total === expected.total && fp === expected.fp) return undefined;
  return (
    `expected total_alert_count=${expected.total}, total_fp_count=${expected.fp}; ` +
    `received total_alert_count=${total}, total_fp_count=${fp}`
  );
};

/** Why the output of the review's `record_preview_outcome` step does not show a real backtest. */
export const backtestProblem = (outcome: unknown): string | undefined => {
  const result = outcome as Record<string, unknown> | null | undefined;
  const ran =
    result?.current_succeeded === true &&
    result.proposed_succeeded === true &&
    result.no_matching_indices !== true &&
    result.current_is_aborted !== true &&
    result.proposed_is_aborted !== true &&
    Number(result.current_alert_count) > 0;
  return ran ? undefined : `the backtest did not run on seeded data: ${JSON.stringify(result)}`;
};
