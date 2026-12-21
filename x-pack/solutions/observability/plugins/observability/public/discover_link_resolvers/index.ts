/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolvers } from '@kbn/alerting-v2-plugin/public';
import {
  ApmRuleType,
  LOG_THRESHOLD_ALERT_TYPE_ID,
  METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID,
  METRIC_THRESHOLD_ALERT_TYPE_ID,
  OBSERVABILITY_THRESHOLD_RULE_TYPE_ID,
  SLO_BURN_RATE_RULE_TYPE_ID,
  SYNTHETICS_STATUS_RULE,
  SYNTHETICS_TLS_RULE,
} from '@kbn/rule-data-utils';
import { resolveAlertsIndexPatternTarget } from './alerts_index_pattern_rules';
import { resolveApmErrorCountTarget } from './apm_error_count_rule';
import { resolveApmTransactionTarget } from './apm_transaction_rule';
import { resolveCustomThresholdTarget } from './custom_threshold_rule';
import { resolveSloBurnRateTarget } from './slo_burn_rate_rule';
import { resolveSyntheticsStatusTarget } from './synthetics_status_rule';
import { resolveSyntheticsTlsTarget } from './synthetics_tls_rule';

/** Discover resolvers for the Observability rule types, keyed by rule type id. */
export const OBSERVABILITY_DISCOVER_LINK_RESOLVERS: AlertDiscoverLinkResolvers = {
  [OBSERVABILITY_THRESHOLD_RULE_TYPE_ID]: resolveCustomThresholdTarget,
  [SLO_BURN_RATE_RULE_TYPE_ID]: resolveSloBurnRateTarget,
  [SYNTHETICS_STATUS_RULE]: resolveSyntheticsStatusTarget,
  [SYNTHETICS_TLS_RULE]: resolveSyntheticsTlsTarget,
  [METRIC_INVENTORY_THRESHOLD_ALERT_TYPE_ID]: resolveAlertsIndexPatternTarget,
  [METRIC_THRESHOLD_ALERT_TYPE_ID]: resolveAlertsIndexPatternTarget,
  [LOG_THRESHOLD_ALERT_TYPE_ID]: resolveAlertsIndexPatternTarget,
  [ApmRuleType.TransactionDuration]: resolveApmTransactionTarget,
  [ApmRuleType.TransactionErrorRate]: resolveApmTransactionTarget,
  [ApmRuleType.ErrorCount]: resolveApmErrorCountTarget,
};
