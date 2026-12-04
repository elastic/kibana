/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { HttpStart } from '@kbn/core-http-browser';
import { parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import { flattenObject } from '@kbn/object-utils';
import {
  ALERT_GROUPING,
  ALERT_INSTANCE_ID,
  ALERT_RULE_NAME,
  ALERT_RULE_UUID,
} from '@kbn/rule-data-utils';
import { stripKeywordSuffix } from '../classic_alerts/utils/map_alert';
import type { AlertEpisode } from '../queries/episodes_query';
import type { EpisodeSearchField } from '../types/episode_data_source';
import { useEpisodeSearchFields } from './use_episode_search_fields';

const DATA_FIELD_PREFIX = 'data.';
const CLASSIC_GROUPING_FIELD_PREFIX = `${ALERT_GROUPING}.`;

const GROUPABLE_FIELD_TYPES = new Set(['string', 'ip']);

const PRESET_COVERED_CLASSIC_FIELDS = new Set<string>([
  ALERT_RULE_NAME,
  ALERT_RULE_UUID,
  ALERT_INSTANCE_ID,
  ALERT_GROUPING,
]);

const isScalar = (value: unknown): boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const isGroupableDataValue = (value: unknown): boolean =>
  isScalar(value) || (Array.isArray(value) && value.some(isScalar));

export interface BuildEpisodeGroupableFieldsInput {
  dataFieldNames: readonly string[];
  additionalSourceFields: readonly EpisodeSearchField[];
  episodes?: readonly AlertEpisode[];
}

export const buildEpisodeGroupableFields = ({
  dataFieldNames,
  additionalSourceFields,
  episodes,
}: BuildEpisodeGroupableFieldsInput): string[] => {
  const dataFields = new Set<string>();
  const dataSuffixes = new Set<string>();

  const addDataField = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    const withoutPrefix = trimmed.startsWith(DATA_FIELD_PREFIX)
      ? trimmed.slice(DATA_FIELD_PREFIX.length)
      : trimmed;
    const suffix = stripKeywordSuffix(withoutPrefix).trim();
    if (!suffix) {
      return;
    }
    dataSuffixes.add(suffix);
    dataFields.add(`${DATA_FIELD_PREFIX}${suffix}`);
  };

  for (const episode of episodes ?? []) {
    for (const key of Object.keys(episode.source_grouping ?? {})) {
      addDataField(key);
    }
    if (episode.episode_data) {
      const parsed = parseEpisodeDataJson(episode.episode_data);
      for (const [key, value] of Object.entries(flattenObject(parsed))) {
        if (isGroupableDataValue(value)) {
          addDataField(key);
        }
      }
    }
  }

  for (const field of additionalSourceFields) {
    if (field.name.startsWith(CLASSIC_GROUPING_FIELD_PREFIX)) {
      addDataField(field.name.slice(CLASSIC_GROUPING_FIELD_PREFIX.length));
    }
  }

  for (const fieldName of dataFieldNames) {
    addDataField(fieldName);
  }

  const eligibleClassicFields = additionalSourceFields.filter((field) => {
    if (!field.aggregatable || !GROUPABLE_FIELD_TYPES.has(field.type)) {
      return false;
    }
    if (
      field.name === ALERT_GROUPING ||
      field.name.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) ||
      field.name.startsWith(DATA_FIELD_PREFIX)
    ) {
      return false;
    }
    const baseName = stripKeywordSuffix(field.name);
    if (PRESET_COVERED_CLASSIC_FIELDS.has(baseName) || dataSuffixes.has(baseName)) {
      return false;
    }
    return true;
  });

  const classicFields = new Set<string>();
  for (const field of eligibleClassicFields) {
    if (!field.name.endsWith('.keyword')) {
      classicFields.add(field.name);
    }
  }
  for (const field of eligibleClassicFields) {
    if (field.name.endsWith('.keyword') && !classicFields.has(stripKeywordSuffix(field.name))) {
      classicFields.add(field.name);
    }
  }

  return [...dataFields, ...classicFields].sort((a, b) => a.localeCompare(b));
};

export interface UseEpisodeGroupableFieldsOptions {
  http: HttpStart;
  episodes?: readonly AlertEpisode[];
  enabled?: boolean;
}

export interface UseEpisodeGroupableFieldsResult {
  fields: string[];
  isLoading: boolean;
}

export const useEpisodeGroupableFields = ({
  http,
  episodes,
  enabled = true,
}: UseEpisodeGroupableFieldsOptions): UseEpisodeGroupableFieldsResult => {
  const { dataFieldNames, additionalSourceFields, isLoading } = useEpisodeSearchFields({
    http,
    enabled,
  });

  const fields = useMemo(
    () =>
      buildEpisodeGroupableFields({
        dataFieldNames,
        additionalSourceFields,
        episodes,
      }),
    [dataFieldNames, additionalSourceFields, episodes]
  );

  return { fields, isLoading };
};
