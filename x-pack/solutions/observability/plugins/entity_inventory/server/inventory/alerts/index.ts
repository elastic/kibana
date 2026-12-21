/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  buildClassicAlertCountQuery,
  CLASSIC_ALERT_INDICES,
  MAX_ALERT_COUNT_ROWS,
  ALERT_COUNT_COLUMN,
  IN_MAINTENANCE_COUNT_COLUMN,
} from './classic_alert_count_query';
export {
  buildAlertingV2AlertCountQuery,
  V2_ALERT_INDEX,
  V2_ALERT_LOOKBACK_MS,
  MAX_V2_ALERT_COUNT_ROWS,
  MAX_V2_RULE_IDS,
  selectRulesForIdentity,
  V2_ALERT_COUNT_COLUMN,
} from './alerting_v2_alert_count_query';
export type { V2AlertRule } from './alerting_v2_alert_count_query';
export { combineAlertCounts } from './combine_alert_counts';
