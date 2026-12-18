/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import { ALERT_INDEX_PATTERN } from '@kbn/rule-data-utils';
import { getAlertRuleParams } from './get_alert_rule_params';

/** Opens the alert's index pattern, filtered by the rule's KQL query when it has one. */
export const resolveAlertsIndexPatternTarget: AlertDiscoverLinkResolver = (alert) => {
  const { [ALERT_INDEX_PATTERN]: indexPattern } = alert;
  if (typeof indexPattern !== 'string') return undefined;

  const { filterQueryText } = getAlertRuleParams<{ filterQueryText?: unknown }>(alert);

  return {
    locatorParams: {
      dataViewSpec: { title: indexPattern, timeFieldName: '@timestamp' },
      ...(typeof filterQueryText === 'string' && filterQueryText
        ? { query: { query: filterQueryText, language: 'kuery' } }
        : {}),
    },
  };
};
