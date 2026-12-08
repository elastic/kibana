/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import { ALERT_INDEX_PATTERN } from '@kbn/rule-data-utils';
import { escapeKuery, escapeQuotes } from '@kbn/es-query';
import type { ObservabilityApmAlert } from '@kbn/alerts-as-data-utils';

import {
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  TRANSACTION_NAME,
  TRANSACTION_TYPE,
} from '@kbn/apm-types';
import { getAlertRuleParams } from './get_alert_rule_params';
import { getEnvironmentKqlFilter } from './get_environment_kql_filter';

/** The APM rule params read when opening Discover. */
export interface ApmRuleParams {
  searchConfiguration?: { query?: { query?: unknown } };
}

const TRANSACTION_GROUP_BY_FIELDS = [SERVICE_NAME, TRANSACTION_TYPE, TRANSACTION_NAME] as const;

const apmTransactionAlertFieldsToKqlQuery = (alert: Record<string, unknown>): string => {
  const fields = alert as Partial<ObservabilityApmAlert>;

  const filters = TRANSACTION_GROUP_BY_FIELDS.reduce<string[]>((acc, fieldName) => {
    const value = fields[fieldName];
    if (value) {
      acc.push(`${escapeKuery(fieldName)}:"${escapeQuotes(value)}"`);
    }
    return acc;
  }, []);

  const environmentFilter = getEnvironmentKqlFilter(fields[SERVICE_ENVIRONMENT]);
  if (environmentFilter) {
    filters.push(environmentFilter);
  }

  if (filters.length === 0) {
    return '';
  }

  if (filters.length === 1) {
    return filters[0];
  }

  return `(${filters.join(' AND ')})`;
};

/** Opens the alert's APM transaction documents, scoped to its group-by fields and the rule query. */
export const resolveApmTransactionTarget: AlertDiscoverLinkResolver = (alert) => {
  const { [ALERT_INDEX_PATTERN]: indexPattern } = alert;
  if (typeof indexPattern !== 'string') return undefined;

  const queryText = getAlertRuleParams<ApmRuleParams>(alert).searchConfiguration?.query?.query;
  const generatedQuery = apmTransactionAlertFieldsToKqlQuery(alert);

  let kqlQuery = generatedQuery;
  if (typeof queryText === 'string' && queryText) {
    kqlQuery = generatedQuery ? `(${queryText}) AND (${generatedQuery})` : queryText;
  }

  return {
    locatorParams: {
      dataViewSpec: { title: indexPattern, timeFieldName: '@timestamp' },
      query: { language: 'kuery', query: kqlQuery },
    },
  };
};
