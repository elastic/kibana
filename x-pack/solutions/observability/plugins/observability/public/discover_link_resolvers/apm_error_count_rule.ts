/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import { ALERT_INDEX_PATTERN } from '@kbn/rule-data-utils';
import { escapeKuery, escapeQuotes } from '@kbn/es-query';
import {
  ERROR_GROUP_ID,
  ERROR_GROUP_NAME,
  PROCESSOR_EVENT,
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  TRANSACTION_NAME,
} from '@kbn/apm-types';
import { ProcessorEvent } from '@kbn/apm-types-shared';
import type { ObservabilityApmAlert } from '@kbn/alerts-as-data-utils';
import { getAlertRuleParams } from './get_alert_rule_params';
import { getEnvironmentKqlFilter } from './get_environment_kql_filter';
import type { ApmRuleParams } from './apm_transaction_rule';

const ERROR_COUNT_GROUP_BY_FIELDS = [
  SERVICE_NAME,
  ERROR_GROUP_ID,
  ERROR_GROUP_NAME,
  TRANSACTION_NAME,
] as const;

const apmErrorCountAlertFieldsToKqlQuery = (alert: Record<string, unknown>): string => {
  const fields = alert as Partial<ObservabilityApmAlert>;

  const filters = ERROR_COUNT_GROUP_BY_FIELDS.reduce<string[]>((acc, fieldName) => {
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

  filters.push(`${escapeKuery(PROCESSOR_EVENT)}:"${escapeQuotes(ProcessorEvent.error)}"`);

  if (filters.length === 1) {
    return filters[0];
  }

  return `(${filters.join(' AND ')})`;
};

/** Opens the alert's APM error documents, scoped to its group-by fields and the rule query. */
export const resolveApmErrorCountTarget: AlertDiscoverLinkResolver = (alert) => {
  const { [ALERT_INDEX_PATTERN]: indexPattern } = alert;
  if (typeof indexPattern !== 'string') return undefined;

  const queryText = getAlertRuleParams<ApmRuleParams>(alert).searchConfiguration?.query?.query;
  const generatedQuery = apmErrorCountAlertFieldsToKqlQuery(alert);
  const kqlQuery =
    typeof queryText === 'string' && queryText
      ? `(${queryText}) AND (${generatedQuery})`
      : generatedQuery;

  return {
    locatorParams: {
      dataViewSpec: { title: indexPattern, timeFieldName: '@timestamp' },
      query: { language: 'kuery', query: kqlQuery },
    },
  };
};
