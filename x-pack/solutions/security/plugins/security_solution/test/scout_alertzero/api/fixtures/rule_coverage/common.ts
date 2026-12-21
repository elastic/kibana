/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Inlined: Playwright's esbuild cannot load the managed YAML behind @kbn/workflows/managed.
export const COVERAGE_REVIEW_WORKFLOW_ID = 'system-security-coverage-review';
/** The sweep the worker starts, which finds the gap and starts the review. */
export const COVERAGE_SWEEP_WORKFLOW_ID = 'system-security-coverage-worker';
export const COVERAGE_ENTRY_PROPOSAL_TITLE = 'Review detection gap';
export const GAP_INDICATOR_INDEX = 'ai-index-idx-security-investigations';
