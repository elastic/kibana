/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildPhraseFilter, type Filter, type TimeRange } from '@kbn/es-query';
import type { IndexThresholdRuleParams } from '@kbn/response-ops-rule-params/index_threshold';
import {
  ALERT_INSTANCE_ID,
  ALERT_RULE_PARAMETERS,
  ALERT_START,
  ALERT_RULE_TYPE_ID,
  ALERT_URL,
  ES_QUERY_ID,
  INDEX_THRESHOLD_ID,
} from '@kbn/rule-data-utils';
import type { ClassicAlertFields } from '../types';
import {
  DISCOVER_CONTEXT_HALF_WINDOW_MINUTES,
  type AlertDiscoverLinkResolver,
  type AlertDiscoverLinkResolvers,
  type AlertDiscoverTarget,
} from '../../utils/discover_href_for_alert';

export const INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID = 'index_threshold_rule_adhoc_data_view';

type IndexThresholdAlertParams = Partial<
  Pick<
    IndexThresholdRuleParams,
    'index' | 'timeField' | 'termField' | 'filterKuery' | 'timeWindowSize' | 'timeWindowUnit'
  >
>;

/** Lookback units in elapsed milliseconds, as the executor measures them (`1d` is 24 hours). */
const LOOKBACK_UNIT_MS: Readonly<Record<string, number>> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/** Upper bound of the space query delay that shifts the evaluated window (alerting `MAX_QUERY_DELAY`). */
const MAX_QUERY_DELAY_MS = 60 * 1000;

const toList = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string' && item.length > 0
  );

const resolveEsQueryTarget: AlertDiscoverLinkResolver = ({ [ALERT_URL]: url }) =>
  typeof url === 'string' && url ? { url } : undefined;

/**
 * Filters to the alert group. The executor groups whenever a term field is set; multi-term
 * instance ids join the values, so only a single term is mapped.
 */
const getIndexThresholdGroupFilters = (
  { termField }: IndexThresholdAlertParams,
  instanceId: unknown,
  dataView: { id: string; title: string }
): Filter[] => {
  const termFields = toList(termField);
  if (termFields.length !== 1 || typeof instanceId !== 'string') {
    return [];
  }

  return [buildPhraseFilter({ name: termFields[0], type: 'string' }, instanceId, dataView)];
};

/**
 * Covers the rule lookback, shifted by up to the maximum query delay, before the alert start, so
 * the documents that triggered the alert are in range. `undefined` when that fits the default
 * window around the start.
 */
const getLookbackTimeRange = (
  { timeWindowSize, timeWindowUnit }: IndexThresholdAlertParams,
  start: unknown
): TimeRange | undefined => {
  if (typeof start !== 'string' || Number.isNaN(Date.parse(start))) return undefined;
  if (typeof timeWindowSize !== 'number' || timeWindowSize <= 0) return undefined;
  if (typeof timeWindowUnit !== 'string' || !Object.hasOwn(LOOKBACK_UNIT_MS, timeWindowUnit)) {
    return undefined;
  }

  const coverageMs = timeWindowSize * LOOKBACK_UNIT_MS[timeWindowUnit] + MAX_QUERY_DELAY_MS;
  const paddingMs = DISCOVER_CONTEXT_HALF_WINDOW_MINUTES * 60 * 1000;
  if (coverageMs <= paddingMs) return undefined;

  const startMs = Date.parse(start);
  return {
    from: new Date(startMs - coverageMs).toISOString(),
    to: new Date(startMs + paddingMs).toISOString(),
  };
};

const resolveIndexThresholdTarget: AlertDiscoverLinkResolver = ({
  [ALERT_RULE_PARAMETERS]: rawParams,
  [ALERT_INSTANCE_ID]: instanceId,
  [ALERT_START]: start,
}) => {
  if (rawParams == null || typeof rawParams !== 'object') return undefined;

  const params = rawParams as IndexThresholdAlertParams;
  const { timeField, filterKuery } = params;
  const indices = toList(params.index);
  if (indices.length === 0 || typeof timeField !== 'string' || !timeField) return undefined;

  const dataView = { id: INDEX_THRESHOLD_ADHOC_DATA_VIEW_ID, title: indices.join(',') };
  const timeRange = getLookbackTimeRange(params, start);

  return {
    locatorParams: {
      dataViewSpec: { ...dataView, timeFieldName: timeField },
      ...(typeof filterKuery === 'string' && filterKuery
        ? { query: { query: filterKuery, language: 'kuery' } }
        : {}),
      filters: getIndexThresholdGroupFilters(params, instanceId, dataView),
      ...(timeRange ? { timeRange } : {}),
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
