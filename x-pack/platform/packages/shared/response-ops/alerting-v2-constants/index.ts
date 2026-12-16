/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export * from './src';

export const DEFAULT_TIME_FIELD = '@timestamp';
export const ALERT_EVENTS_DATA_STREAM = '.rule-events';
export const ALERT_ACTIONS_DATA_STREAM = '.alert-actions';

export const ALERTING_V2_SECTION_ID = 'alertingV2';
export const ALERTING_V2_RULES_APP_ID = 'rules';
export const ALERTING_V2_RULES_BASE_PATH = `/app/management/${ALERTING_V2_SECTION_ID}/${ALERTING_V2_RULES_APP_ID}`;
export const ALERTING_V2_RULES_TAB_ID = 'v2Rules';
export const ALERTING_V2_RULE_LIBRARY_APP_ID = 'rule_library';
export const ALERTING_V2_RULE_LIBRARY_LOCATOR = 'ALERTING_V2_RULE_LIBRARY_LOCATOR';
export const ALERTING_V2_RULES_LOCATOR = 'ALERTING_V2_RULES_LOCATOR';
export const ALERTING_V2_EPISODES_LOCATOR = 'ALERTING_V2_EPISODES_LOCATOR';
export const ALERTING_V2_ACTION_POLICIES_LOCATOR = 'ALERTING_V2_ACTION_POLICIES_LOCATOR';
export const ALERTING_V2_EXECUTION_HISTORY_LOCATOR = 'ALERTING_V2_EXECUTION_HISTORY_LOCATOR';
export const ALERTING_V2_ACTION_POLICIES_APP_ID = 'action_policies';
export const ALERTING_V2_EPISODES_APP_ID = 'alerts';
/** Episodes list status filter value that selects every status, the one the URL carries. */
export const ALERTING_V2_EPISODES_STATUS_ALL = 'all' as const;
export const ALERTING_V2_EPISODES_BASE_PATH = `/app/management/${ALERTING_V2_SECTION_ID}/${ALERTING_V2_EPISODES_APP_ID}`;
export const ALERTING_V2_EXECUTION_HISTORY_APP_ID = 'execution_history';

export const ALERTING_V2_RULE_API_PATH = '/api/alerting/v2/rules' as const;
export const ALERTING_V2_INTERNAL_RULE_API_PATH = '/internal/alerting/v2/rules' as const;
export const ALERTING_V2_INTERNAL_RULE_MATCH_API_PATH =
  `${ALERTING_V2_INTERNAL_RULE_API_PATH}/_match` as const;
export const ALERTING_V2_INTERNAL_CHANGE_HISTORY_RULES_API_PATH =
  '/internal/alerting/v2/change_history/rules' as const;
export const ALERTING_V2_INTERNAL_SERIES_API_PATH = '/internal/alerting/v2/series' as const;
export const ALERTING_V2_INTERNAL_ALERTS_API_PATH = '/internal/alerting/v2/alerts' as const;
export const ALERTING_V2_INTERNAL_ALERTS_DELETE_PREVIEW_API_PATH =
  `${ALERTING_V2_INTERNAL_ALERTS_API_PATH}/_delete_preview` as const;
export const ALERTING_V2_INTERNAL_ALERTS_DELETE_API_PATH =
  `${ALERTING_V2_INTERNAL_ALERTS_API_PATH}/_delete` as const;
export const ALERTING_V2_INTERNAL_ALERTS_DELETE_LAST_RUN_API_PATH =
  `${ALERTING_V2_INTERNAL_ALERTS_API_PATH}/_delete_last_run` as const;
export const ALERTING_V2_EPISODES_API_PATH = '/api/alerting/v2/alerts' as const;
export const ALERTING_V2_ACTION_POLICY_API_PATH = '/api/alerting/v2/action_policies' as const;
export const ALERTING_V2_INTERNAL_EXTERNAL_SOURCE_API_PATH =
  '/internal/alerting/v2/external_sources' as const;
export const ALERTING_V2_INTERNAL_ACTION_POLICY_API_PATH =
  '/internal/alerting/v2/action_policies' as const;
export const ALERTING_V2_INTERNAL_ACTION_POLICY_MATCH_API_PATH =
  `${ALERTING_V2_INTERNAL_ACTION_POLICY_API_PATH}/_match` as const;
export const ALERTING_V2_INTERNAL_ACTION_POLICY_ROUTING_TAGS_API_PATH =
  `${ALERTING_V2_INTERNAL_ACTION_POLICY_API_PATH}/routing_tags` as const;
export const ALERTING_V2_INTERNAL_ACTION_POLICY_TEST_API_PATH =
  `${ALERTING_V2_INTERNAL_ACTION_POLICY_API_PATH}/{id}/_test` as const;
export const ALERTING_V2_INTERNAL_ACTION_POLICY_TEST_PREVIEW_API_PATH =
  `${ALERTING_V2_INTERNAL_ACTION_POLICY_TEST_API_PATH}/preview` as const;
export const ALERTING_V2_ACTION_POLICY_EXECUTION_HISTORY_API_PATH =
  '/api/alerting/v2/execution_history/action_policies' as const;
export const ALERTING_V2_EXECUTION_HISTORY_RULES_API_PATH =
  '/api/alerting/v2/execution_history/rules' as const;
export const ALERTING_V2_INTERNAL_SUGGESTIONS_RULE_EVENT_FIELDS_API_PATH =
  '/internal/alerting/v2/suggestions/rule_event_fields' as const;
export const ALERTING_V2_INTERNAL_SUGGESTIONS_MATCHER_VALUES_API_PATH =
  '/internal/alerting/v2/suggestions/values' as const;
export const ALERTING_V2_INTERNAL_SUGGESTIONS_USER_PROFILES_API_PATH =
  '/internal/alerting/v2/suggestions/user_profiles' as const;
export const ALERTING_V2_INTERNAL_RULE_TEMPLATE_API_PATH =
  '/internal/alerting/v2/rule_templates' as const;
