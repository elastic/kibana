/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Inlined: Playwright's esbuild cannot load the managed YAML behind @kbn/workflows/managed.
export const COVERAGE_REVIEW_WORKFLOW_ID = 'system-security-coverage-review';
export const RULE_CREATION_WORKFLOW_ID = 'system-security-rule-creation';
/** The title `coverage_review.yaml` gives the entry proposal. */
export const COVERAGE_ENTRY_PROPOSAL_TITLE = 'Review detection gap';
/** The backing index of the knowledge indicators. All spaces share it. */
export const GAP_INDICATOR_INDEX = 'ai-index-idx-security-investigations';
