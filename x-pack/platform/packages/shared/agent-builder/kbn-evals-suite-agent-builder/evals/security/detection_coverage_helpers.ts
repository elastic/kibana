/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Shared by the detection-coverage specs in `security/` and `isolated/`.

export const FIND_RULES_TOOL_ID = 'security.find_rules';
export const FIND_PREBUILT_RULES_TOOL_ID = 'security.find_prebuilt_rules';
export const CREATE_RULE_TOOL_ID = 'security.create_detection_rule';
export const REDIRECT_TOOL_ID = 'security.build_redirect_url';

export const FLEET_BULK_INSTALL_PATH = '/api/fleet/epm/packages/_bulk';
export const AGENTS_API_BASE_PATH = '/api/agent_builder/agents';

/** At most `SMALL_SKILL_THRESHOLD` (3) skills, so the skill router is skipped. */
export const COVERAGE_SKILL_IDS = [
  'detection-coverage',
  'find-security-rules',
  'recommend-prebuilt-rules',
];

/** Every verdict the skill may return; asserting "exactly one" needs the whole set. */
export const ALL_VERDICTS = [
  'covered_enabled',
  'covered_disabled',
  'prebuilt_available',
  'no_coverage',
] as const;

export type Verdict = (typeof ALL_VERDICTS)[number];

export interface ToolCallStep {
  type?: string;
  tool_id?: string;
  params?: Record<string, unknown>;
  results?: unknown[];
}

export const toolCalls = (steps: ToolCallStep[], toolId: string): ToolCallStep[] =>
  steps.filter((step) => step?.type === 'tool_call' && step.tool_id === toolId);

/**
 * The verdict the answer actually commits to.
 *
 * The skill is told to lead with one verdict token. Mentioning several would make the
 * recommendation ambiguous for a human and unusable for the workflow, so a multi-verdict
 * answer is a failure, not a pass with noise.
 */
export const verdictsMentioned = (answer: string): Verdict[] =>
  ALL_VERDICTS.filter((verdict) => answer.includes(verdict));

/**
 * The assistant's final answer. `converse` returns the whole message list, so the reply
 * under test is the last entry, not a `message` field on the response.
 */
export const answerOf = (response: { messages: Array<{ message: string }> }): string =>
  response.messages[response.messages.length - 1]?.message ?? '';

/** Case-insensitive: the answer may bold or re-case a rule name. */
export const mentionsRule = (answer: string, ruleName: string): boolean =>
  answer.toLowerCase().includes(ruleName.toLowerCase());
