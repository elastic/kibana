/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { ProfileFieldAccess, ProfileRestrictions } from '../../common/profile_restrictions';
import { resolveProfileFieldAccess } from '../../common/profile_restrictions';
import type { ClusterSettingsResponse } from './cluster_settings';
import { bySettingsPriority } from './cluster_settings';

type RestrictionKey = keyof ProfileRestrictions;

interface SettingsGroup {
  serverless?: {
    search?: { boost_profile?: { restrictions?: Partial<Record<RestrictionKey, string[]>> } };
  };
}

export type ProfileRestrictionsSettingsResponse = ClusterSettingsResponse<SettingsGroup>;

const RESTRICTIONS_FILTER_PATH = '*.serverless.search.boost_profile.restrictions';

/** Reads both settings, with transient settings over persistent ones over defaults. */
export const toProfileRestrictions = (
  response: ProfileRestrictionsSettingsResponse
): ProfileRestrictions => {
  const settingsGroups = bySettingsPriority(response).map(
    (group) => group?.serverless?.search?.boost_profile?.restrictions
  );
  const readList = (key: RestrictionKey): string[] =>
    settingsGroups.map((settings) => settings?.[key]).find(Array.isArray) ?? [];
  return { public: readList('public'), read_only: readList('read_only') };
};

/** Reading cluster settings needs `monitor`, so this takes the internal user's client. */
export const getProfileRestrictions = async (
  internalClient: ElasticsearchClient
): Promise<ProfileRestrictions> => {
  const response: ProfileRestrictionsSettingsResponse = await internalClient.cluster.getSettings({
    include_defaults: true,
    filter_path: RESTRICTIONS_FILTER_PATH,
  });
  return toProfileRestrictions(response);
};

export const getProfileFieldAccess = async (
  internalClient: ElasticsearchClient
): Promise<ProfileFieldAccess> =>
  resolveProfileFieldAccess(await getProfileRestrictions(internalClient));
