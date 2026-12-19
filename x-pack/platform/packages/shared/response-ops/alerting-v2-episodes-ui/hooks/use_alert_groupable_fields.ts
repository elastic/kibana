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
const NON_LEAF_FIELD_TYPES = new Set(['object', 'nested']);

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

export interface BuildAlertGroupableFieldsInput {
  dataFieldNames: readonly string[];
  additionalSourceFields: readonly EpisodeSearchField[];
  alerts?: readonly AlertEpisode[];
}

export const buildAlertGroupableFields = ({
  dataFieldNames,
  additionalSourceFields,
  alerts,
}: BuildAlertGroupableFieldsInput): string[] => {
  const dataFields = new Set<string>();
  const dataSuffixes = new Set<string>();

  const addDataSubPath = (rawSubPath: string) => {
    const suffix = stripKeywordSuffix(rawSubPath.trim()).trim();
    if (!suffix) {
      return;
    }
    dataSuffixes.add(suffix);
    dataFields.add(`${DATA_FIELD_PREFIX}${suffix}`);
  };

  for (const alert of alerts ?? []) {
    for (const key of Object.keys(alert.source_grouping ?? {})) {
      addDataSubPath(key);
    }
    if (alert.episode_data) {
      const parsed = parseEpisodeDataJson(alert.episode_data);
      for (const [key, value] of Object.entries(flattenObject(parsed))) {
        if (isGroupableDataValue(value)) {
          addDataSubPath(key);
        }
      }
    }
  }

  for (const field of additionalSourceFields) {
    if (
      field.name.startsWith(CLASSIC_GROUPING_FIELD_PREFIX) &&
      !NON_LEAF_FIELD_TYPES.has(field.type)
    ) {
      addDataSubPath(field.name.slice(CLASSIC_GROUPING_FIELD_PREFIX.length));
    }
  }

  for (const fieldName of dataFieldNames) {
    const trimmed = fieldName.trim();
    const subPath = trimmed.startsWith(DATA_FIELD_PREFIX)
      ? trimmed.slice(DATA_FIELD_PREFIX.length)
      : trimmed;
    addDataSubPath(subPath);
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

export interface UseAlertGroupableFieldsOptions {
  http: HttpStart;
  alerts?: readonly AlertEpisode[];
  enabled?: boolean;
}

export interface UseAlertGroupableFieldsResult {
  fields: string[];
  isLoading: boolean;
}

export const useAlertGroupableFields = ({
  http,
  alerts,
  enabled = true,
}: UseAlertGroupableFieldsOptions): UseAlertGroupableFieldsResult => {
  const { dataFieldNames, additionalSourceFields, isLoading } = useEpisodeSearchFields({
    http,
    enabled,
  });

  const fields = useMemo(
    () =>
      buildAlertGroupableFields({
        dataFieldNames,
        additionalSourceFields,
        alerts,
      }),
    [dataFieldNames, additionalSourceFields, alerts]
  );

  return { fields, isLoading };
};
