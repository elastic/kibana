/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPhraseFilter, type Filter } from '@kbn/es-query';
import type { IndexThresholdRuleParams } from '@kbn/response-ops-rule-params/index_threshold';
import {
  ALERT_INSTANCE_ID,
  ALERT_RULE_PARAMETERS,
  ALERT_RULE_TYPE_ID,
  ALERT_URL,
  ES_QUERY_ID,
  INDEX_THRESHOLD_ID,
} from '@kbn/rule-data-utils';
import type { ClassicAlertFields } from '../types';
import type {
  AlertDiscoverLinkResolver,
  AlertDiscoverLinkResolvers,
  AlertDiscoverTarget,
} from '../../utils/discover_href_for_alert';

export const INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID = 'index_threshold_rule_adhoc_data_view';

type IndexThresholdAlertParams = Partial<
  Pick<IndexThresholdRuleParams, 'index' | 'timeField' | 'groupBy' | 'termField' | 'filterKuery'>
>;

const toList = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item.length > 0
  );

const resolveEsQueryTarget: AlertDiscoverLinkResolver = ({ [ALERT_URL]: url }) =>
  typeof url === 'string' && url ? { url } : undefined;

/** Filters to the alert group; multi-term instance ids join the values, so only one term is mapped. */
const getIndexThresholdGroupFilters = (
  { groupBy, termField }: IndexThresholdAlertParams,
  instanceId: unknown,
  dataView: { id: string; title: string }
): Filter[] => {
  const termFields = toList(termField);
  if (groupBy !== 'top' || termFields.length !== 1 || typeof instanceId !== 'string') {
    return [];
  }

  return [buildPhraseFilter({ name: termFields[0], type: 'string' }, instanceId, dataView)];
};

const resolveIndexThresholdTarget: AlertDiscoverLinkResolver = ({
  [ALERT_RULE_PARAMETERS]: rawParams,
  [ALERT_INSTANCE_ID]: instanceId,
}) => {
  if (rawParams == null || typeof rawParams !== 'object') return undefined;

  const params = rawParams as IndexThresholdAlertParams;
  const { timeField, filterKuery } = params;
  const indices = toList(params.index);
  if (indices.length === 0 || typeof timeField !== 'string' || !timeField) return undefined;

  const dataView = { id: INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID, title: indices.join(',') };

  return {
    locatorParams: {
      dataViewSpec: { ...dataView, timeFieldName: timeField },
      ...(typeof filterKuery === 'string' && filterKuery
        ? { query: { query: filterKuery, language: 'kuery' } }
        : {}),
      filters: getIndexThresholdGroupFilters(params, instanceId, dataView),
    },
  };
};

/** Discover resolvers for the stack rule types owned by this package. */
export const STACK_DISCOVER_LINK_RESOLVERS: AlertDiscoverLinkResolvers = {
  [ES_QUERY_ID]: resolveEsQueryTarget,
  [INDEX_THRESHOLD_ID]: resolveIndexThresholdTarget,
};

/** Whether a resolver is registered for the rule type. */
export const hasDiscoverLinkResolver = (
  resolvers: AlertDiscoverLinkResolvers,
  ruleTypeId: string | undefined
): boolean => ruleTypeId != null && Object.hasOwn(resolvers, ruleTypeId);

/** Resolves where Discover should open for a classic alert document, or `undefined` when it cannot. */
export const getClassicAlertDiscoverTarget = (
  alert: ClassicAlertFields,
  resolvers: AlertDiscoverLinkResolvers
): AlertDiscoverTarget | undefined => {
  const { [ALERT_RULE_TYPE_ID]: ruleTypeId } = alert;
  if (typeof ruleTypeId !== 'string' || !hasDiscoverLinkResolver(resolvers, ruleTypeId)) {
    return undefined;
  }

  return resolvers[ruleTypeId](alert);
};
