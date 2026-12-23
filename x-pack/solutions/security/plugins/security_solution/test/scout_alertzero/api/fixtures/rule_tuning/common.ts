/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Inlined: Playwright's esbuild cannot load the managed YAML behind @kbn/workflows/managed.
export const RULE_TUNING_REVIEW_WORKFLOW_ID = 'system-security-rule-tuning-review';
/** The sweep the worker starts, which finds what was seeded and starts the reviews. */
export const RULE_TUNING_SWEEP_WORKFLOW_ID = 'system-security-rule-tuning-worker';
/** The title `tuning_review.yaml` gives the entry proposal. */
export const TUNING_ENTRY_PROPOSAL_TITLE = 'Review rule for tuning';
export const APPLIED_TAG = 'detection-watch:tuning-applied';
export const DISMISSED_TAG = 'detection-watch:tuning-dismissed';
export const ACKNOWLEDGED_TAG = 'detection-watch:tuning-acknowledged';
/** Written on every alert that reached a decision, next to the tag of the outcome. */
export const REVIEWED_TAG = 'detection-watch:tuning-reviewed';
