/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import { flattenObject } from '@kbn/object-utils';
import { parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import { ALERT_GROUPING, ALERT_INSTANCE_ID } from '@kbn/rule-data-utils';

export interface AlertGrouping {
  /** The grouping field names, in display order. */
  fields: string[];
  /** The values `fields` are looked up in, by dotted path. */
  data: Record<string, unknown>;
}

export const EMPTY_GROUPING: AlertGrouping = { fields: [], data: {} };

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The instance id of an ungrouped classic alert says nothing when it is the catch-all `*`. */
const UNINFORMATIVE_INSTANCE_IDS = new Set(['*', '']);

/**
 * The group a classic alert belongs to: `kibana.alert.grouping` when the rule groups, else the
 * alert's instance id (what most classic rule types key their alerts by).
 */
export const getClassicGrouping = (source: Record<string, unknown>): AlertGrouping => {
  const grouping = source[ALERT_GROUPING];
  if (isPlainRecord(grouping)) {
    const data = flattenObject(grouping);
    const fields = Object.keys(data);
    if (fields.length > 0) {
      return { fields, data };
    }
  }
  const instanceId = Array.isArray(source[ALERT_INSTANCE_ID])
    ? source[ALERT_INSTANCE_ID][0]
    : source[ALERT_INSTANCE_ID];
  if (typeof instanceId === 'string' && !UNINFORMATIVE_INSTANCE_IDS.has(instanceId)) {
    return { fields: [ALERT_INSTANCE_ID], data: { [ALERT_INSTANCE_ID]: instanceId } };
  }
  return EMPTY_GROUPING;
};

/**
 * The group of an alerting v2 episode: the rule's grouping fields, looked up in the episode's
 * `episode_data`. Same as the alerts table's grouping column.
 */
export const getV2Grouping = (
  ruleGroupingFields: readonly string[] | undefined,
  episodeData: unknown
): AlertGrouping =>
  ruleGroupingFields?.length
    ? { fields: [...ruleGroupingFields], data: parseEpisodeDataJson(episodeData) }
    : EMPTY_GROUPING;

const toTimestamp = (value?: string): number | undefined => {
  if (!value) {
    return undefined;
  }
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : time;
};

/**
 * How long an alert has been active, in milliseconds: the recorded duration when there is one,
 * else the time since it started.
 */
export const getAlertDurationMs = ({
  durationMs,
  startedAt,
  now = Date.now(),
}: {
  durationMs?: number;
  startedAt?: string;
  now?: number;
}): number | undefined => {
  if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) {
    return durationMs;
  }
  const start = toTimestamp(startedAt);
  return start === undefined ? undefined : Math.max(0, now - start);
};

/** A classic alert's `kibana.alert.duration.us` (microseconds) in milliseconds. */
export const durationUsToMs = (value: unknown): number | undefined => {
  const raw = Array.isArray(value) ? value[0] : value;
  const us = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(us) && us > 0 ? us / 1000 : undefined;
};

export type KqlValidation = { isValid: true } | { isValid: false };

/** Whether `queryString` parses as KQL. A blank query is valid: it filters nothing. */
export const validateKql = (queryString: string): KqlValidation => {
  if (!queryString.trim()) {
    return { isValid: true };
  }
  try {
    fromKueryExpression(queryString);
    return { isValid: true };
  } catch {
    return { isValid: false };
  }
};

/** The ES query a KQL string means for classic alerts, or `undefined` for a blank string. */
export const buildClassicKqlFilter = (queryString?: string) => {
  const trimmed = queryString?.trim();
  return trimmed ? toElasticsearchQuery(fromKueryExpression(trimmed)) : undefined;
};
