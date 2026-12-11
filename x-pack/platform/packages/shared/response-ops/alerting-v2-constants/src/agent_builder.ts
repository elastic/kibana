/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Namespace prefix for Alerting V2 Agent Builder tool ids. */
export const ALERTING_NAMESPACE = 'platform.alerting';

const alertingTool = (name: string) => `${ALERTING_NAMESPACE}.${name}`;

/**
 * Tool ids exposed by the Alerting V2 Agent Builder skills
 * (`rule-authoring` and `action-policy-authoring`).
 */
export const ALERTING_TOOL_IDS = {
  manageRule: alertingTool('manage_rule'),
  manageActionPolicy: alertingTool('manage_action_policy'),
  linkRuleAndActionPolicy: alertingTool('link_rule_and_action_policy'),
  attachRule: alertingTool('attach_rule'),
  attachActionPolicy: alertingTool('attach_action_policy'),
} as const;

/**
 * Kibana HTTP API operation ids the `rule-authoring` and `action-policy-authoring` skill points the agent to,
 * as listed in the `@elastic/schemas` Kibana registry.
 */
export const ALERTING_API_IDS = {
  listRules: 'alerting-v2.get-alerting-v2-rules',
  getRule: 'alerting-v2.get-alerting-v2-rules-id',
  listActionPolicies: 'alerting-v2.get-alerting-v2-action-policies',
  getActionPolicy: 'alerting-v2.get-alerting-v2-action-policies-id',
} as const;

export const RULE_AUTHORING_SKILL_ID = 'rule-authoring';
export const ACTION_POLICY_AUTHORING_SKILL_ID = 'action-policy-authoring';
export const UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID = 'universal-alerting-failure-diagnosis';

/**
 * Markdown skill badge that invokes the `universal-alerting-failure-diagnosis` skill. The Agent Builder chat
 * renders it as a skill chip and the model treats it as an explicit request to load the skill.
 */
export const getUniversalAlertingFailureDiagnosisSkillBadge = (): string =>
  `[/${UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID}](skill://${UNIVERSAL_ALERTING_FAILURE_DIAGNOSIS_SKILL_ID})`;

/**
 * Markdown skill badge that invokes the `rule-authoring` skill. The Agent Builder chat renders it
 * as a skill chip and the model treats it as an explicit request to load the skill.
 */
export const getRuleAuthoringSkillBadge = (): string =>
  `[/${RULE_AUTHORING_SKILL_ID}](skill://${RULE_AUTHORING_SKILL_ID})`;

/**
 * Markdown skill badge that invokes the `action-policy-authoring` skill. The Agent Builder chat
 * renders it as a skill chip and the model treats it as an explicit request to load the skill.
 */
export const getActionPolicyAuthoringSkillBadge = (): string =>
  `[/${ACTION_POLICY_AUTHORING_SKILL_ID}](skill://${ACTION_POLICY_AUTHORING_SKILL_ID})`;

/**
 * Initial message sent to the Agent Builder when the user clicks "Create with
 * AI Agent" on the Alerting V2 rules list page / create-rule flyout.
 */
export const CREATE_WITH_AGENT_INITIAL_PROMPT = `${getRuleAuthoringSkillBadge()} Help me create a new alerting v2 rule. Ask me what I want to monitor and guide me through the setup.`;

/**
 * Initial message sent to the Agent Builder when the user sends their text from the
 * create rule search. It embeds the user's request instead of asking what to monitor.
 */
export const getCreateRuleWithAgentPrompt = (request: string): string =>
  `${getRuleAuthoringSkillBadge()} Help me create a new alerting v2 rule. This is what I want to monitor: ${request}`;

/**
 * Initial message sent to the Agent Builder when the user clicks "Create with
 * AI Agent" on the Alerting V2 action policies list empty state.
 */
export const CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT = `${getActionPolicyAuthoringSkillBadge()} Help me create a new alerting v2 action policy. Ask me how I want to match, group, and notify on alerts and guide me through the setup.`;
