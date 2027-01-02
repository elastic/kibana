/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Stable Content List `id` / query-key scope for the rules list page. */
export const RULES_CONTENT_LIST_ID = 'alerting-v2-rules';

/** Stable Content List `id` / query-key scope for the rule library page. */
export const RULE_TEMPLATES_CONTENT_LIST_ID = 'alerting-v2-rule-templates';

/** Stable Content List `id` / query-key scope for the external sources page. */
export const EXTERNAL_SOURCES_CONTENT_LIST_ID = 'alerting-v2-external-sources';

export {
  ALERTING_V2_RULE_API_PATH,
  ALERTING_V2_INTERNAL_RULE_API_PATH,
  ALERTING_V2_INTERNAL_RULE_MATCH_API_PATH,
  ALERTING_V2_INTERNAL_CHANGE_HISTORY_RULES_API_PATH,
  ALERTING_V2_ACTION_POLICY_API_PATH,
  ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH,
  ALERTING_V2_EXECUTION_HISTORY_RULES_API_PATH,
  ALERTING_V2_INTERNAL_RULE_TEMPLATE_API_PATH,
  ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH,
  CREATE_WITH_AGENT_INITIAL_PROMPT,
  CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT,
  getCreateRuleWithAgentPrompt,
} from '@kbn/alerting-v2-constants';

export const AGENT_BUILDER_NEW_CONVERSATION_PATH = '/agents/elastic-ai-agent/conversations/new';
