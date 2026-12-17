/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { BoostLimits } from '../../common/profile_validation';
import type { BoostLimitsByType, BoostProfileType } from '../../common/types';
import type { ClusterSettingsResponse } from './cluster_settings';
import { bySettingsPriority } from './cluster_settings';

/** What Elasticsearch applies when the operator sets no limit. */
const DEFAULT_LIMITS: BoostLimits = { minBoost: 0, maxBoost: 5000 };

type RangeLimitKey = 'min' | 'max' | 'max_multiple' | 'integers_only';

/** `serverless.search.boost_profile.boost_range_limits.{indices,data_streams}.*`, as strings. */
type RangeLimitSettings = Partial<Record<BoostProfileType, Partial<Record<RangeLimitKey, string>>>>;

interface SettingsGroup {
  serverless?: { search?: { boost_profile?: { boost_range_limits?: RangeLimitSettings } } };
}

export type BoostLimitsSettingsResponse = ClusterSettingsResponse<SettingsGroup>;

const LIMITS_FILTER_PATH = '*.serverless.search.boost_profile.boost_range_limits';

/** Reads the limits of each type, with transient settings over persistent ones over defaults. */
export const toBoostLimits = (response: BoostLimitsSettingsResponse): BoostLimitsByType => {
  const settingsGroups = bySettingsPriority(response).map(
    (group) => group?.serverless?.search?.boost_profile?.boost_range_limits
  );
  const readLimit = (type: BoostProfileType, key: RangeLimitKey): number | undefined =>
    settingsGroups
      .map((settings) => settings?.[type]?.[key])
      .filter((value): value is string => value !== undefined)
      .map(Number)
      .find(Number.isFinite);
  // Elasticsearch returns settings as strings, so a flag is the text "true".
  const readFlag = (type: BoostProfileType, key: RangeLimitKey): boolean =>
    settingsGroups
      .map((settings) => settings?.[type]?.[key])
      .find((value) => value !== undefined) === 'true';
  const getLimits = (type: BoostProfileType): BoostLimits => {
    const maxRatio = readLimit(type, 'max_multiple');
    return {
      minBoost: readLimit(type, 'min') ?? DEFAULT_LIMITS.minBoost,
      maxBoost: readLimit(type, 'max') ?? DEFAULT_LIMITS.maxBoost,
      // A max multiple of 0 means there's no limit on the ratio.
      ...(maxRatio ? { maxRatio } : {}),
      ...(readFlag(type, 'integers_only') ? { integersOnly: true } : {}),
    };
  };
  return { indices: getLimits('indices'), data_streams: getLimits('data_streams') };
};

/** Reading cluster settings needs `monitor`, so this takes the internal user's client. */
export const getBoostLimits = async (
  internalClient: ElasticsearchClient
): Promise<BoostLimitsByType> => {
  const response: BoostLimitsSettingsResponse = await internalClient.cluster.getSettings({
    include_defaults: true,
    filter_path: LIMITS_FILTER_PATH,
  });
  return toBoostLimits(response);
};
