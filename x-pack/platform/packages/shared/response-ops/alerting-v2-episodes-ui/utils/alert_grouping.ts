/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataView } from '@kbn/data-views-plugin/common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { getValueByFieldPath, parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import {
  ALERT_CASE_IDS,
  ALERT_FLAPPING,
  ALERT_GROUPING,
  ALERT_INSTANCE_ID,
  ALERT_MAINTENANCE_WINDOW_IDS,
  ALERT_REASON,
  ALERT_RULE_CATEGORY,
  ALERT_RULE_NAME,
  ALERT_RULE_TYPE_ID,
  ALERT_RULE_UUID,
  ALERT_SEVERITY,
  ALERT_START,
  ALERT_UUID,
  ALERT_WORKFLOW_STATUS,
  ALERT_WORKFLOW_TAGS,
  TIMESTAMP,
} from '@kbn/rule-data-utils';
import type { ClassicAlertActionContext } from '../classic_alerts/utils/map_alert';
import { getSourceFieldValue, stripKeywordSuffix } from '../classic_alerts/utils/map_alert';
import { isSourceEpisode, type AlertEpisode } from '../queries/episodes_query';
import {
  getConnectorSource,
  getEpisodeSourceLabel,
  UNIVERSAL_SOURCE_LABEL,
} from '../source_labels';
import type { EpisodeDataSource } from '../types/episode_data_source';
import {
  ALERTS_GROUP_BY_OPTION_GROUP,
  ALERTS_GROUP_BY_OPTION_RULE,
  ALERTS_GROUP_BY_OPTION_SOURCE,
  ALERTS_GROUP_BY_UNGROUPED_LABEL,
} from '../components/translations';
import {
  formatGroupingValue,
  formatGroupingValueForDisplay,
  getNonEmptyGroupingFields,
} from './episode_grouping_data';

export const MAX_GROUPING_LEVELS = 3;

export const ALERT_GROUP_BY_PRESET = {
  RULE: 'rule',
  GROUP: 'group',
  SOURCE: 'source',
} as const;

export type AlertGroupByPreset = (typeof ALERT_GROUP_BY_PRESET)[keyof typeof ALERT_GROUP_BY_PRESET];

export const ALERT_GROUP_BY_PRESETS: readonly AlertGroupByPreset[] = [
  ALERT_GROUP_BY_PRESET.RULE,
  ALERT_GROUP_BY_PRESET.GROUP,
  ALERT_GROUP_BY_PRESET.SOURCE,
];

export const NULL_GROUP_KEY = '__null_group__';
export const NULL_GROUP_LABEL = '--';
export const UNGROUPED_GROUP_KEY = '__ungrouped__';

const DATA_FIELD_PREFIX = 'data.';
const CLASSIC_GROUPING_FIELD_PREFIX = `${ALERT_GROUPING}.`;
const SHORT_RULE_ID_LENGTH = 7;

type CachedRule = FindRulesResponse['items'][number];

const PRESET_SET = new Set<string>(ALERT_GROUP_BY_PRESETS);

export const isAlertGroupByPreset = (field: string): field is AlertGroupByPreset =>
  PRESET_SET.has(field);

export const getGroupByFieldLabel = (field: string): string => {
  switch (field) {
    case ALERT_GROUP_BY_PRESET.RULE:
      return ALERTS_GROUP_BY_OPTION_RULE;
    case ALERT_GROUP_BY_PRESET.GROUP:
      return ALERTS_GROUP_BY_OPTION_GROUP;
    case ALERT_GROUP_BY_PRESET.SOURCE:
      return ALERTS_GROUP_BY_OPTION_SOURCE;
    default:
      return field;
  }
};

export const normalizeGroupByFields = (fields?: readonly string[]): string[] => {
  if (!fields?.length) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of fields) {
    const field = raw.trim();
    if (!field || seen.has(field)) {
      continue;
    }
    seen.add(field);
    normalized.push(field);
    if (normalized.length >= MAX_GROUPING_LEVELS) {
      break;
    }
  }
  return normalized;
};

const CLASSIC_MAPPED_FIELD_READERS: ReadonlyMap<string, (alert: AlertEpisode) => unknown> = new Map<
  string,
  (alert: AlertEpisode) => unknown
>([
  [TIMESTAMP, (alert) => alert['@timestamp']],
  [ALERT_UUID, (alert) => alert['episode.id']],
  [
    ALERT_INSTANCE_ID,
    (alert) => (alert.source_action_context as ClassicAlertActionContext | undefined)?.instanceId,
  ],
  [ALERT_START, (alert) => alert.triggered_at],
  [ALERT_REASON, (alert) => alert.reason],
  [ALERT_RULE_UUID, (alert) => alert['rule.id']],
  [ALERT_RULE_NAME, (alert) => alert['rule.name']],
  [ALERT_RULE_CATEGORY, (alert) => alert.rule_category],
  [
    ALERT_RULE_TYPE_ID,
    (alert) => (alert.source_action_context as ClassicAlertActionContext | undefined)?.ruleTypeId,
  ],
  [ALERT_SEVERITY, (alert) => alert.severity],
  [
    ALERT_WORKFLOW_STATUS,
    (alert) =>
      (alert.source_action_context as ClassicAlertActionContext | undefined)?.workflowStatus,
  ],
  [ALERT_WORKFLOW_TAGS, (alert) => alert.last_tags],
  [
    ALERT_CASE_IDS,
    (alert) => (alert.source_action_context as ClassicAlertActionContext | undefined)?.caseIds,
  ],
  [ALERT_FLAPPING, (alert) => alert.is_flapping],
  [ALERT_MAINTENANCE_WINDOW_IDS, (alert) => alert.maintenance_window_ids],
]);

export const getExtraClassicSourceFields = (groupBy?: readonly string[]): string[] => {
  const effective = normalizeGroupByFields(groupBy);
  if (effective.length === 0) {
    return [];
  }

  const extraFields = new Set<string>();
  for (const field of effective) {
    if (isAlertGroupByPreset(field)) {
      continue;
    }
    if (field.startsWith(DATA_FIELD_PREFIX)) {
      const subPath = field.slice(DATA_FIELD_PREFIX.length).trim();
      const baseName = stripKeywordSuffix(subPath);
      if (
        subPath &&
        baseName !== ALERT_GROUPING &&
        !baseName.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) &&
        !CLASSIC_MAPPED_FIELD_READERS.has(baseName)
      ) {
        extraFields.add(subPath);
      }
      continue;
    }
    const baseName = stripKeywordSuffix(field);
    if (
      baseName === ALERT_GROUPING ||
      baseName.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) ||
      CLASSIC_MAPPED_FIELD_READERS.has(baseName)
    ) {
      continue;
    }
    extraFields.add(field);
  }

  return Array.from(extraFields).sort();
};

export interface AlertGroupingContext {
  rulesCache: Record<string, CachedRule>;
  sourceDataViewsByRule?: Map<string, DataView>;
  additionalSource?: Pick<EpisodeDataSource, 'id' | 'label' | 'icon'>;
  parsedDataCache?: WeakMap<AlertEpisode, Record<string, unknown>>;
}

export interface AlertGroupSourceMeta {
  connectorSource?: string;
  sourceId?: string;
}

export interface AlertGroupValue {
  key: string;
  label: string;
  isNullGroup?: boolean;
  isUngrouped?: boolean;
  ruleId?: string;
  groupingFields?: readonly string[];
  groupingData?: Record<string, unknown>;
  representativeRuleId?: string;
  sourceMeta?: AlertGroupSourceMeta;
}

export interface AlertGroupNode {
  id: string;
  field: string;
  level: number;
  key: string;
  label: string;
  isNullGroup?: boolean;
  isUngrouped?: boolean;
  ruleId?: string;
  groupingFields?: readonly string[];
  groupingData?: Record<string, unknown>;
  representativeRuleId?: string;
  sourceMeta?: AlertGroupSourceMeta;
  count: number;
  alerts: AlertEpisode[];
  children: AlertGroupNode[];
}

const getParsedAlertData = (
  alert: AlertEpisode,
  cache?: WeakMap<AlertEpisode, Record<string, unknown>>
): Record<string, unknown> => {
  const cached = cache?.get(alert);
  if (cached !== undefined) {
    return cached;
  }
  const parsed = parseEpisodeDataJson(alert.episode_data);
  cache?.set(alert, parsed);
  return parsed;
};

const getFieldValueWithKeywordFallback = (
  source: Record<string, unknown>,
  field: string
): unknown => {
  const direct = getSourceFieldValue(source, field);
  if (direct !== undefined) {
    return direct;
  }
  const baseName = stripKeywordSuffix(field);
  return baseName !== field ? getSourceFieldValue(source, baseName) : undefined;
};

const extractClassicBuiltInFieldValue = (alert: AlertEpisode, field: string): unknown => {
  const baseName = stripKeywordSuffix(field);
  const reader = CLASSIC_MAPPED_FIELD_READERS.get(baseName);
  if (reader) {
    return reader(alert);
  }
  if (baseName === ALERT_GROUPING && alert.source_grouping) {
    return alert.source_grouping;
  }
  if (baseName.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) && alert.source_grouping) {
    return getSourceFieldValue(
      alert.source_grouping,
      baseName.slice(CLASSIC_GROUPING_FIELD_PREFIX.length)
    );
  }
  return undefined;
};

const canonicalizeGroupKeyValue = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeGroupKeyValue);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort((a, b) => a.localeCompare(b))
        .map((key) => [key, canonicalizeGroupKeyValue(record[key])] as const)
    );
  }
  return value;
};

const makeNullGroupValue = (): AlertGroupValue => ({
  key: NULL_GROUP_KEY,
  label: NULL_GROUP_LABEL,
  isNullGroup: true,
});

const extractRuleGroupValue = (
  alert: AlertEpisode,
  context: AlertGroupingContext
): AlertGroupValue => {
  const ruleId = alert['rule.id']?.trim() || '';
  const alertData = getParsedAlertData(alert, context.parsedDataCache);
  const dataRuleName =
    typeof alertData.rule_name === 'string' && alertData.rule_name.trim() !== ''
      ? alertData.rule_name.trim()
      : undefined;
  const eventRuleName =
    typeof alert['rule.name'] === 'string' && alert['rule.name'].trim() !== ''
      ? alert['rule.name'].trim()
      : undefined;

  if (ruleId) {
    const cachedName = context.rulesCache[ruleId]?.metadata?.name?.trim();
    const label =
      cachedName || eventRuleName || dataRuleName || ruleId.slice(0, SHORT_RULE_ID_LENGTH);
    return {
      key: `rule:${ruleId}`,
      label,
      ruleId,
    };
  }

  const fallbackName = dataRuleName || eventRuleName;
  if (fallbackName) {
    return {
      key: `ruleName:${fallbackName}`,
      label: fallbackName,
    };
  }

  return makeNullGroupValue();
};

const extractEntityGroupValue = (
  alert: AlertEpisode,
  context: AlertGroupingContext
): AlertGroupValue => {
  let rawFields: readonly string[];
  let groupingData: Record<string, unknown>;
  let dataView: DataView | undefined;
  let representativeRuleId: string | undefined;

  if (isSourceEpisode(alert)) {
    const actionContext = alert.source_action_context as ClassicAlertActionContext | undefined;
    if (actionContext?.instanceId === '*') {
      return {
        key: UNGROUPED_GROUP_KEY,
        label: ALERTS_GROUP_BY_UNGROUPED_LABEL,
        isUngrouped: true,
      };
    }
    groupingData = alert.source_grouping ?? {};
    rawFields = Object.keys(groupingData);
  } else {
    const ruleId = alert['rule.id'];
    const rule = ruleId ? context.rulesCache[ruleId] : undefined;
    rawFields = rule?.grouping?.fields ?? [];
    groupingData = getParsedAlertData(alert, context.parsedDataCache);
    dataView = ruleId ? context.sourceDataViewsByRule?.get(ruleId) : undefined;
    representativeRuleId = ruleId || undefined;
  }

  if (rawFields.length === 0) {
    return {
      key: UNGROUPED_GROUP_KEY,
      label: ALERTS_GROUP_BY_UNGROUPED_LABEL,
      isUngrouped: true,
    };
  }

  const nonEmptyFields = getNonEmptyGroupingFields(rawFields, groupingData, dataView);
  if (nonEmptyFields.length === 0) {
    return makeNullGroupValue();
  }

  const sortedFields = [...nonEmptyFields].sort((a, b) => a.localeCompare(b));
  const keyPairs: Array<[string, unknown]> = [];
  const labelPairs: Array<[string, string]> = [];
  const normalizedData: Record<string, unknown> = {};

  for (const field of sortedFields) {
    const rawValue = getValueByFieldPath(groupingData, field);
    const formatted = formatGroupingValue(field, rawValue, dataView).trim();
    keyPairs.push([field, canonicalizeGroupKeyValue(rawValue)]);
    labelPairs.push([field, formatted]);
    normalizedData[field] = rawValue;
  }

  return {
    key: `group:${JSON.stringify(keyPairs)}`,
    label: labelPairs.map(([field, val]) => `${field}: ${val}`).join(', '),
    groupingFields: sortedFields,
    groupingData: normalizedData,
    representativeRuleId,
  };
};

const extractSourceGroupValue = (
  alert: AlertEpisode,
  context: AlertGroupingContext
): AlertGroupValue => {
  const connectorSource = getConnectorSource(alert.source);
  if (connectorSource) {
    return {
      key: `connector:${connectorSource}`,
      label: connectorSource,
      sourceMeta: { connectorSource },
    };
  }

  if (isSourceEpisode(alert)) {
    const sources = context.additionalSource ? [context.additionalSource] : undefined;
    const label = getEpisodeSourceLabel(alert.source_id, sources);
    return {
      key: `source:${alert.source_id}`,
      label,
      sourceMeta: { sourceId: alert.source_id },
    };
  }

  return {
    key: 'source:universal',
    label: UNIVERSAL_SOURCE_LABEL,
    sourceMeta: { sourceId: undefined },
  };
};

const extractCustomFieldValue = (
  alert: AlertEpisode,
  field: string,
  context: AlertGroupingContext
): AlertGroupValue => {
  let rawValue: unknown;

  if (field.startsWith(DATA_FIELD_PREFIX)) {
    const subPath = field.slice(DATA_FIELD_PREFIX.length).trim();
    if (!isSourceEpisode(alert)) {
      const alertData = getParsedAlertData(alert, context.parsedDataCache);
      rawValue = getFieldValueWithKeywordFallback(alertData, subPath);
    } else {
      if (alert.source_grouping) {
        rawValue = getFieldValueWithKeywordFallback(alert.source_grouping, subPath);
      }
      if (rawValue === undefined && alert.custom_fields) {
        rawValue =
          alert.custom_fields[subPath] ??
          getFieldValueWithKeywordFallback(alert.custom_fields, subPath);
      }
      if (rawValue === undefined) {
        rawValue = extractClassicBuiltInFieldValue(alert, subPath);
      }
    }
  } else if (isSourceEpisode(alert)) {
    if (alert.custom_fields && Object.hasOwn(alert.custom_fields, field)) {
      rawValue = alert.custom_fields[field];
    } else {
      const baseName = stripKeywordSuffix(field);
      if (alert.custom_fields && Object.hasOwn(alert.custom_fields, baseName)) {
        rawValue = alert.custom_fields[baseName];
      } else {
        rawValue = extractClassicBuiltInFieldValue(alert, field);
      }
    }
  }

  const formatted = formatGroupingValueForDisplay(rawValue).trim();
  if (!formatted) {
    return makeNullGroupValue();
  }

  return {
    key: `value:${formatted}`,
    label: formatted,
  };
};

export const extractGroupValue = (
  alert: AlertEpisode,
  field: string,
  context: AlertGroupingContext
): AlertGroupValue => {
  switch (field) {
    case ALERT_GROUP_BY_PRESET.RULE:
      return extractRuleGroupValue(alert, context);
    case ALERT_GROUP_BY_PRESET.GROUP:
      return extractEntityGroupValue(alert, context);
    case ALERT_GROUP_BY_PRESET.SOURCE:
      return extractSourceGroupValue(alert, context);
    default:
      return extractCustomFieldValue(alert, field, context);
  }
};

const buildGroupLevel = (
  alerts: readonly AlertEpisode[],
  fields: readonly string[],
  level: number,
  parentId: string,
  context: AlertGroupingContext
): AlertGroupNode[] => {
  const field = fields[level];
  const buckets = new Map<string, { value: AlertGroupValue; alerts: AlertEpisode[] }>();

  for (const alert of alerts) {
    const groupValue = extractGroupValue(alert, field, context);
    const existing = buckets.get(groupValue.key);
    if (existing) {
      existing.alerts.push(alert);
    } else {
      buckets.set(groupValue.key, { value: groupValue, alerts: [alert] });
    }
  }

  const isLeafLevel = level === fields.length - 1;
  const nodes: AlertGroupNode[] = [];

  for (const { value, alerts: bucketAlerts } of buckets.values()) {
    const id = parentId ? `${parentId}/${level}:${value.key}` : `${level}:${value.key}`;
    const children = isLeafLevel
      ? []
      : buildGroupLevel(bucketAlerts, fields, level + 1, id, context);

    nodes.push({
      id,
      field,
      level,
      key: value.key,
      label: value.label,
      isNullGroup: value.isNullGroup,
      isUngrouped: value.isUngrouped,
      ruleId: value.ruleId,
      groupingFields: value.groupingFields,
      groupingData: value.groupingData,
      representativeRuleId: value.representativeRuleId,
      sourceMeta: value.sourceMeta,
      count: bucketAlerts.length,
      alerts: isLeafLevel ? bucketAlerts : [],
      children,
    });
  }

  nodes.sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    const labelCompare = a.label.localeCompare(b.label);
    if (labelCompare !== 0) {
      return labelCompare;
    }
    return a.key.localeCompare(b.key);
  });

  return nodes;
};

export const buildAlertGroupTree = (
  alerts: readonly AlertEpisode[],
  groupByFields: readonly string[],
  context: AlertGroupingContext
): AlertGroupNode[] => {
  const effectiveFields = normalizeGroupByFields(groupByFields);
  if (effectiveFields.length === 0 || alerts.length === 0) {
    return [];
  }

  const contextWithCache: AlertGroupingContext = context.parsedDataCache
    ? context
    : { ...context, parsedDataCache: new WeakMap<AlertEpisode, Record<string, unknown>>() };

  return buildGroupLevel(alerts, effectiveFields, 0, '', contextWithCache);
};

export const collectGroupAlerts = (node: AlertGroupNode): AlertEpisode[] =>
  node.children.length === 0 ? [...node.alerts] : node.children.flatMap(collectGroupAlerts);
