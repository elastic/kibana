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
  ALERT_END,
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
  EPISODES_GROUP_BY_OPTION_GROUP,
  EPISODES_GROUP_BY_OPTION_RULE,
  EPISODES_GROUP_BY_OPTION_SOURCE,
  EPISODES_GROUP_BY_UNGROUPED_LABEL,
} from '../components/translations';
import {
  formatGroupingValue,
  formatGroupingValueForDisplay,
  getNonEmptyGroupingFields,
} from './episode_grouping_data';

export const MAX_GROUPING_LEVELS = 3;

export const EPISODE_GROUP_BY_PRESET = {
  RULE: 'rule',
  GROUP: 'group',
  SOURCE: 'source',
} as const;

export type EpisodeGroupByPreset =
  (typeof EPISODE_GROUP_BY_PRESET)[keyof typeof EPISODE_GROUP_BY_PRESET];

export const EPISODE_GROUP_BY_PRESETS: readonly EpisodeGroupByPreset[] = [
  EPISODE_GROUP_BY_PRESET.RULE,
  EPISODE_GROUP_BY_PRESET.GROUP,
  EPISODE_GROUP_BY_PRESET.SOURCE,
];

export const NULL_GROUP_KEY = '__null_group__';
export const NULL_GROUP_LABEL = '--';
export const UNGROUPED_GROUP_KEY = '__ungrouped__';

const DATA_FIELD_PREFIX = 'data.';
const CLASSIC_GROUPING_FIELD_PREFIX = `${ALERT_GROUPING}.`;
const SHORT_RULE_ID_LENGTH = 7;

type CachedRule = FindRulesResponse['items'][number];

const PRESET_SET = new Set<string>(EPISODE_GROUP_BY_PRESETS);

export const isEpisodeGroupByPreset = (field: string): field is EpisodeGroupByPreset =>
  PRESET_SET.has(field);

export const getGroupByFieldLabel = (field: string): string => {
  switch (field) {
    case EPISODE_GROUP_BY_PRESET.RULE:
      return EPISODES_GROUP_BY_OPTION_RULE;
    case EPISODE_GROUP_BY_PRESET.GROUP:
      return EPISODES_GROUP_BY_OPTION_GROUP;
    case EPISODE_GROUP_BY_PRESET.SOURCE:
      return EPISODES_GROUP_BY_OPTION_SOURCE;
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

const CLASSIC_MAPPED_FIELD_READERS: Readonly<Record<string, (ep: AlertEpisode) => unknown>> = {
  [TIMESTAMP]: (ep) => ep['@timestamp'],
  [ALERT_UUID]: (ep) => ep['episode.id'],
  [ALERT_INSTANCE_ID]: (ep) =>
    (ep.source_action_context as ClassicAlertActionContext | undefined)?.instanceId,
  [ALERT_START]: (ep) => ep.first_timestamp,
  [ALERT_END]: (ep) => ep.last_timestamp,
  [ALERT_REASON]: (ep) => ep.reason,
  [ALERT_RULE_UUID]: (ep) => ep['rule.id'],
  [ALERT_RULE_NAME]: (ep) => ep['rule.name'],
  [ALERT_RULE_CATEGORY]: (ep) => ep.rule_category,
  [ALERT_RULE_TYPE_ID]: (ep) =>
    (ep.source_action_context as ClassicAlertActionContext | undefined)?.ruleTypeId,
  [ALERT_SEVERITY]: (ep) => ep.severity,
  [ALERT_WORKFLOW_STATUS]: (ep) =>
    (ep.source_action_context as ClassicAlertActionContext | undefined)?.workflowStatus,
  [ALERT_WORKFLOW_TAGS]: (ep) => ep.last_tags,
  [ALERT_CASE_IDS]: (ep) =>
    (ep.source_action_context as ClassicAlertActionContext | undefined)?.caseIds,
  [ALERT_FLAPPING]: (ep) => ep.is_flapping,
  [ALERT_MAINTENANCE_WINDOW_IDS]: (ep) => ep.maintenance_window_ids,
};

export const getExtraClassicSourceFields = (groupBy?: readonly string[]): string[] => {
  const effective = normalizeGroupByFields(groupBy);
  if (effective.length === 0) {
    return [];
  }

  const extraFields = new Set<string>();
  for (const field of effective) {
    if (isEpisodeGroupByPreset(field)) {
      continue;
    }
    if (field.startsWith(DATA_FIELD_PREFIX)) {
      const subPath = field.slice(DATA_FIELD_PREFIX.length).trim();
      if (subPath && !(stripKeywordSuffix(subPath) in CLASSIC_MAPPED_FIELD_READERS)) {
        extraFields.add(subPath);
      }
      continue;
    }
    const baseName = stripKeywordSuffix(field);
    if (
      baseName === ALERT_GROUPING ||
      baseName.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) ||
      baseName in CLASSIC_MAPPED_FIELD_READERS
    ) {
      continue;
    }
    extraFields.add(field);
  }

  return Array.from(extraFields).sort();
};

export interface EpisodeGroupingContext {
  rulesCache: Record<string, CachedRule>;
  sourceDataViewsByRule?: Map<string, DataView>;
  additionalSource?: Pick<EpisodeDataSource, 'id' | 'label' | 'icon'>;
  parsedDataCache?: WeakMap<AlertEpisode, Record<string, unknown>>;
}

export interface EpisodeGroupSourceMeta {
  connectorSource?: string;
  sourceId?: string;
}

export interface EpisodeGroupValue {
  key: string;
  label: string;
  isNullGroup?: boolean;
  isUngrouped?: boolean;
  ruleId?: string;
  groupingFields?: readonly string[];
  groupingData?: Record<string, unknown>;
  representativeRuleId?: string;
  sourceMeta?: EpisodeGroupSourceMeta;
}

export interface EpisodeGroupNode {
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
  sourceMeta?: EpisodeGroupSourceMeta;
  count: number;
  episodes: AlertEpisode[];
  children: EpisodeGroupNode[];
}

const getParsedEpisodeData = (
  episode: AlertEpisode,
  cache?: WeakMap<AlertEpisode, Record<string, unknown>>
): Record<string, unknown> => {
  if (cache?.has(episode)) {
    return cache.get(episode)!;
  }
  const parsed = parseEpisodeDataJson(episode.episode_data);
  cache?.set(episode, parsed);
  return parsed;
};

const makeNullGroupValue = (): EpisodeGroupValue => ({
  key: NULL_GROUP_KEY,
  label: NULL_GROUP_LABEL,
  isNullGroup: true,
});

const extractRuleGroupValue = (
  episode: AlertEpisode,
  context: EpisodeGroupingContext
): EpisodeGroupValue => {
  const ruleId = episode['rule.id']?.trim() || '';
  const episodeData = getParsedEpisodeData(episode, context.parsedDataCache);
  const dataRuleName =
    typeof episodeData.rule_name === 'string' && episodeData.rule_name.trim() !== ''
      ? episodeData.rule_name.trim()
      : undefined;
  const eventRuleName =
    typeof episode['rule.name'] === 'string' && episode['rule.name'].trim() !== ''
      ? episode['rule.name'].trim()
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
  episode: AlertEpisode,
  context: EpisodeGroupingContext
): EpisodeGroupValue => {
  let rawFields: readonly string[];
  let groupingData: Record<string, unknown>;
  let dataView: DataView | undefined;
  let representativeRuleId: string | undefined;

  if (isSourceEpisode(episode)) {
    const actionContext = episode.source_action_context as ClassicAlertActionContext | undefined;
    if (actionContext?.instanceId === '*') {
      return {
        key: UNGROUPED_GROUP_KEY,
        label: EPISODES_GROUP_BY_UNGROUPED_LABEL,
        isUngrouped: true,
      };
    }
    groupingData = episode.source_grouping ?? {};
    rawFields = Object.keys(groupingData);
  } else {
    const ruleId = episode['rule.id'];
    const rule = ruleId ? context.rulesCache[ruleId] : undefined;
    rawFields = rule?.grouping?.fields ?? [];
    groupingData = getParsedEpisodeData(episode, context.parsedDataCache);
    dataView = ruleId ? context.sourceDataViewsByRule?.get(ruleId) : undefined;
    representativeRuleId = ruleId || undefined;
  }

  const nonEmptyFields = getNonEmptyGroupingFields(rawFields, groupingData, dataView);
  if (nonEmptyFields.length === 0) {
    return {
      key: UNGROUPED_GROUP_KEY,
      label: EPISODES_GROUP_BY_UNGROUPED_LABEL,
      isUngrouped: true,
    };
  }

  const sortedFields = [...nonEmptyFields].sort((a, b) => a.localeCompare(b));
  const canonicalPairs: Array<[string, string]> = [];
  const normalizedData: Record<string, unknown> = {};

  for (const field of sortedFields) {
    const rawValue = getValueByFieldPath(groupingData, field);
    const formatted = formatGroupingValue(field, rawValue, dataView).trim();
    canonicalPairs.push([field, formatted]);
    normalizedData[field] = rawValue;
  }

  return {
    key: `group:${JSON.stringify(canonicalPairs)}`,
    label: canonicalPairs.map(([field, val]) => `${field}: ${val}`).join(', '),
    groupingFields: sortedFields,
    groupingData: normalizedData,
    representativeRuleId,
  };
};

const extractSourceGroupValue = (
  episode: AlertEpisode,
  context: EpisodeGroupingContext
): EpisodeGroupValue => {
  const connectorSource = getConnectorSource(episode.source);
  if (connectorSource) {
    return {
      key: `connector:${connectorSource}`,
      label: connectorSource,
      sourceMeta: { connectorSource },
    };
  }

  if (isSourceEpisode(episode)) {
    const sources = context.additionalSource ? [context.additionalSource] : undefined;
    const label = getEpisodeSourceLabel(episode.source_id, sources);
    return {
      key: `source:${episode.source_id}`,
      label,
      sourceMeta: { sourceId: episode.source_id },
    };
  }

  return {
    key: 'source:universal',
    label: UNIVERSAL_SOURCE_LABEL,
    sourceMeta: { sourceId: undefined },
  };
};

const extractCustomFieldValue = (
  episode: AlertEpisode,
  field: string,
  context: EpisodeGroupingContext
): EpisodeGroupValue => {
  let rawValue: unknown;

  if (field.startsWith(DATA_FIELD_PREFIX)) {
    const subPath = field.slice(DATA_FIELD_PREFIX.length);
    if (!isSourceEpisode(episode)) {
      const episodeData = getParsedEpisodeData(episode, context.parsedDataCache);
      rawValue = getSourceFieldValue(episodeData, subPath);
    } else {
      if (episode.source_grouping) {
        rawValue = getSourceFieldValue(episode.source_grouping, subPath);
      }
      if (rawValue === undefined && episode.custom_fields) {
        rawValue =
          episode.custom_fields[subPath] ?? getSourceFieldValue(episode.custom_fields, subPath);
      }
    }
  } else if (isSourceEpisode(episode)) {
    if (episode.custom_fields && Object.hasOwn(episode.custom_fields, field)) {
      rawValue = episode.custom_fields[field];
    } else {
      const baseName = stripKeywordSuffix(field);
      if (episode.custom_fields && Object.hasOwn(episode.custom_fields, baseName)) {
        rawValue = episode.custom_fields[baseName];
      } else if (baseName in CLASSIC_MAPPED_FIELD_READERS) {
        rawValue = CLASSIC_MAPPED_FIELD_READERS[baseName](episode);
      } else if (baseName.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) && episode.source_grouping) {
        rawValue = getSourceFieldValue(
          episode.source_grouping,
          baseName.slice(CLASSIC_GROUPING_FIELD_PREFIX.length)
        );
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
  episode: AlertEpisode,
  field: string,
  context: EpisodeGroupingContext
): EpisodeGroupValue => {
  switch (field) {
    case EPISODE_GROUP_BY_PRESET.RULE:
      return extractRuleGroupValue(episode, context);
    case EPISODE_GROUP_BY_PRESET.GROUP:
      return extractEntityGroupValue(episode, context);
    case EPISODE_GROUP_BY_PRESET.SOURCE:
      return extractSourceGroupValue(episode, context);
    default:
      return extractCustomFieldValue(episode, field, context);
  }
};

const buildGroupLevel = (
  episodes: readonly AlertEpisode[],
  fields: readonly string[],
  level: number,
  parentId: string,
  context: EpisodeGroupingContext
): EpisodeGroupNode[] => {
  const field = fields[level];
  const buckets = new Map<string, { value: EpisodeGroupValue; episodes: AlertEpisode[] }>();

  for (const episode of episodes) {
    const groupValue = extractGroupValue(episode, field, context);
    const existing = buckets.get(groupValue.key);
    if (existing) {
      existing.episodes.push(episode);
    } else {
      buckets.set(groupValue.key, { value: groupValue, episodes: [episode] });
    }
  }

  const isLeafLevel = level === fields.length - 1;
  const nodes: EpisodeGroupNode[] = [];

  for (const { value, episodes: bucketEpisodes } of buckets.values()) {
    const id = parentId ? `${parentId}/${level}:${value.key}` : `${level}:${value.key}`;
    const children = isLeafLevel
      ? []
      : buildGroupLevel(bucketEpisodes, fields, level + 1, id, context);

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
      count: bucketEpisodes.length,
      episodes: isLeafLevel ? bucketEpisodes : [],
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

export const buildEpisodeGroupTree = (
  episodes: readonly AlertEpisode[],
  groupByFields: readonly string[],
  context: EpisodeGroupingContext
): EpisodeGroupNode[] => {
  const effectiveFields = normalizeGroupByFields(groupByFields);
  if (effectiveFields.length === 0 || episodes.length === 0) {
    return [];
  }

  const contextWithCache: EpisodeGroupingContext = context.parsedDataCache
    ? context
    : { ...context, parsedDataCache: new WeakMap<AlertEpisode, Record<string, unknown>>() };

  return buildGroupLevel(episodes, effectiveFields, 0, '', contextWithCache);
};
