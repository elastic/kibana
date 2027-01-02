/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import type { SyntheticsMonitorStatusRuleParams } from '@kbn/response-ops-rule-params/synthetics_monitor_status';
import { nodeBuilder, toKqlExpression } from '@kbn/es-query';
import { getAlertRuleParams } from './get_alert_rule_params';
import {
  SYNTHETICS_TEMP_DATA_VIEW,
  mapExtraSyntheticsFilters,
  scopeSyntheticsQuery,
} from './synthetics_common';

/**
 *
 * @param params from a Synthetics Monitor Status Alert
 * @returns KQL query string
 */
export function syntheticsMonitorStatusAlertParamsToKqlQuery(
  params: Partial<SyntheticsMonitorStatusRuleParams>
): string {
  const { condition, kqlQuery, ...rest } = params;

  const filters = mapExtraSyntheticsFilters(rest, kqlQuery);

  filters.push(nodeBuilder.is('monitor.status', 'down'));

  return toKqlExpression(nodeBuilder.and(filters));
}

/** Opens the down checks of the monitors the rule selects. */
export const resolveSyntheticsStatusTarget: AlertDiscoverLinkResolver = (alert) => {
  const params = getAlertRuleParams<SyntheticsMonitorStatusRuleParams>(alert);
  const query = syntheticsMonitorStatusAlertParamsToKqlQuery(params);

  return {
    locatorParams: {
      query: { language: 'kuery', query: scopeSyntheticsQuery(query, alert, 'observer.name') },
      dataViewSpec: SYNTHETICS_TEMP_DATA_VIEW,
    },
  };
};
