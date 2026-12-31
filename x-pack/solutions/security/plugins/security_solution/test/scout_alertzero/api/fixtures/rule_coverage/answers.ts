/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepScript } from '../review_harness';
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
  index: string;
  name: string;
  description: string;
  query: string;
}>;

/** The rule the draft step drafts for the gap. The query is in the form the step returns it. */
export const draftedRule = ({
  name,
  eventsIndex,
}: {
  name: string;
  eventsIndex: string;
}): DraftedRule => ({
  index: eventsIndex,
  name: `${name}-drafted-rule`,
  description: `Detects ${GAP_PROCESS_NAME} processes.`,
  query: `FROM ${eventsIndex} METADATA _id,_index,_version\n| WHERE process.name == "${GAP_PROCESS_NAME}"`,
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

/** What the scripted model answers to the draft step: the index it picks, the query and metadata. */
export type DraftScript = Readonly<{
  /** Absent when no index fits the gap. */
  index?: string;
  query: string;
  metadata: Readonly<Record<string, unknown>>;
}>;

export const draftScript = ({ index, name, description, query }: DraftedRule): DraftScript => ({
  index,
  query,
  metadata: {
    name,
    description,
    tags: [],
    tactics: [],
    techniques: [],
    severity: 'medium',
    risk_score: 47,
    interval: '5m',
    lookback: '1m',
  },
});

/** No index fits the gap, so the step rejects it as NO_DATA. */
export const noDataDraftScript = (rule: DraftedRule): DraftScript => ({
  ...draftScript(rule),
  index: undefined,
});

/** Metadata without a name, which the step rejects as INVALID_OUTPUT: a retry can fix that. */
export const invalidDraftScript = (rule: DraftedRule): DraftScript => {
  const script = draftScript(rule);
  return { ...script, metadata: { ...script.metadata, name: '' } };
};

/**
 * A complete draft the workflow cannot copy onto the investigation: the rule name is the
 * attachment's label, which the rule attachment caps at 1,000 characters.
 */
export const uncopyableDraftScript = (rule: DraftedRule): DraftScript =>
  draftScript({ ...rule, name: 'x'.repeat(1_001) });

// Lines only the draft step's ES|QL and metadata prompts carry.
const ESQL_PROMPT = 'help in creating Elastic Detection (SIEM) rules of ES|QL type';
const METADATA_PROMPT = 'write the metadata of an Elastic Detection (SIEM) rule';

/** Replies to the draft step's model calls, which run without an agent. */
export const draftStepScript = ({ index, query, metadata }: DraftScript): StepScript => {
  const toolArgs: Readonly<Record<string, Record<string, unknown>>> = {
    select_resources: {
      targets: index ? [{ reason: 'Holds the gap events.', type: 'data_stream', name: index }] : [],
    },
    request_documentation: { commands: [], functions: [] },
  };
  return {
    toolArgs: (toolName) => toolArgs[toolName],
    text: (prompt) => {
      if (prompt.includes(METADATA_PROMPT)) {
        return JSON.stringify(metadata);
      }
      return prompt.includes(ESQL_PROMPT) ? `\`\`\`esql\n${query}\n\`\`\`` : undefined;
    },
  };
};

/** The field only the coverage check agent's answer has. */
export const VERDICT_ANSWER_FIELD = 'verdict';
