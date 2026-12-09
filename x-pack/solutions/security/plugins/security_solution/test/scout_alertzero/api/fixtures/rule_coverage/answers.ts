/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GAP_PROCESS_NAME } from './seed';

/** The `coverage_check` answer: no rule covers the gap, so the review drafts one. */
export const NO_COVERAGE_VERDICT = {
  verdict: 'no_coverage',
  rule_id: '',
  rule_name: '',
  prebuilt_version: 0,
  rationale: `- No rule matches ${GAP_PROCESS_NAME}.\n- No rule detects the gap.`,
  rationale_summary: `No rule detects ${GAP_PROCESS_NAME} reverse shells.`,
  technique_matches: true,
};

/** The rule the `draft_creation` agent drafts for the gap. */
export const draftedRule = ({ name, eventsIndex }: { name: string; eventsIndex: string }) => ({
  name: `${name}-drafted-rule`,
  description: `Detects ${GAP_PROCESS_NAME} processes.`,
  query: `FROM ${eventsIndex} METADATA _id, _index, _version | WHERE process.name == "${GAP_PROCESS_NAME}"`,
  language: 'esql',
  type: 'esql',
  interval: '5m',
  from: 'now-6m',
  to: 'now',
  severity: 'medium',
  risk_score: 47,
  threat: [],
  tags: [],
});

export type DraftedRule = ReturnType<typeof draftedRule>;

/** The `draft_creation` answer for `rule`. The workflow copies the rule onto the investigation by value. */
export const draftAnswer = (rule: DraftedRule) => ({
  rule,
  attachment_id: 'scout-rule-draft',
  attachment_version: 1,
  reason: '',
  rejection_code: '',
});

/** The agents of a coverage review, told apart by a property only their output schema has. */
export const COVERAGE_AGENTS = { verdict: 'verdict', draft: 'rejection_code' } as const;
export type CoverageAgent = keyof typeof COVERAGE_AGENTS;
