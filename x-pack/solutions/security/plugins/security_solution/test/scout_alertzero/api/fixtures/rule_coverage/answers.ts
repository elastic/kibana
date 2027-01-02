/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GAP_PROCESS_NAME } from './seed';

// Type aliases, not interfaces, so the answers fit the scripted model's `Record<string, unknown>`.
export type VerdictAnswer = Readonly<{
  verdict: string;
  rule_id: string;
  rule_name: string;
  prebuilt_version: number;
  rationale: string;
  rationale_summary: string;
  technique_matches: boolean;
}>;

/** The `coverage_check` answer: no rule covers the gap, so the review drafts one. */
export const NO_COVERAGE_VERDICT: VerdictAnswer = {
  verdict: 'no_coverage',
  rule_id: '',
  rule_name: '',
  prebuilt_version: 0,
  rationale: `- No rule matches ${GAP_PROCESS_NAME}.\n- No rule detects the gap.`,
  rationale_summary: `No rule detects ${GAP_PROCESS_NAME} reverse shells.`,
  technique_matches: true,
};

export type DraftedRule = Readonly<{
  name: string;
  description: string;
  query: string;
  language: 'esql';
  type: 'esql';
  interval: string;
  from: string;
  to: string;
  severity: 'medium';
  risk_score: number;
  threat: [];
  tags: [];
}>;

export type DraftAnswer = Readonly<{
  rule: DraftedRule;
  attachment_id: string;
  attachment_version: number;
  reason: string;
  rejection_code: string;
}>;

/** The rule the `draft_creation` agent drafts for the gap. */
export const draftedRule = ({
  name,
  eventsIndex,
}: {
  name: string;
  eventsIndex: string;
}): DraftedRule => ({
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

/** The `coverage_check` answer that names the rule `ruleId`, with any verdict. */
export const coveredVerdict = ({
  verdict,
  ruleId,
  ruleName,
  prebuiltVersion = 0,
}: {
  verdict: string;
  ruleId: string;
  ruleName: string;
  prebuiltVersion?: number;
}): VerdictAnswer => ({
  verdict,
  rule_id: ruleId,
  rule_name: ruleName,
  prebuilt_version: prebuiltVersion,
  rationale: `- Rule ${ruleName} matches ${GAP_PROCESS_NAME} processes.\n- It detects the gap.`,
  rationale_summary: `Rule ${ruleName} detects ${GAP_PROCESS_NAME} reverse shells.`,
  technique_matches: true,
});

/** The `draft_creation` answer for `rule`. The workflow copies the rule onto the investigation by value. */
export const draftAnswer = (rule: DraftedRule): DraftAnswer => ({
  rule,
  attachment_id: 'scout-rule-draft',
  attachment_version: 1,
  reason: '',
  rejection_code: '',
});

/** The `draft_creation` answer when the tool rejected the request: no draft, and `rejection_code`. */
export const rejectedDraftAnswer = ({
  rule,
  rejectionCode,
  reason,
}: {
  rule: DraftedRule;
  rejectionCode: 'NO_DATA' | 'INCOHERENT';
  reason: string;
}): DraftAnswer => ({
  rule: { ...rule, name: '', description: '', query: '', interval: '' },
  attachment_id: '',
  attachment_version: 0,
  reason,
  rejection_code: rejectionCode,
});

/**
 * A complete draft the workflow cannot copy onto the investigation: the rule name is the
 * attachment's label, which the rule attachment caps at 1,000 characters.
 */
export const uncopyableDraftAnswer = (rule: DraftedRule): DraftAnswer =>
  draftAnswer({ ...rule, name: 'x'.repeat(1_001) });

/** The `extract_search_terms` answer: what the candidate search looks for. */
export const SEARCH_TERMS = {
  techniques: ['T1059'],
  phrases: ['reverse shell'],
  word: GAP_PROCESS_NAME,
};

/** The field only the answer of each coverage model call has, which tells their questions apart. */
export const AGENT_ANSWER_FIELD = {
  terms: 'word',
  verdict: 'verdict',
  draft: 'rejection_code',
} as const;
export type CoverageAgent = keyof typeof AGENT_ANSWER_FIELD;
