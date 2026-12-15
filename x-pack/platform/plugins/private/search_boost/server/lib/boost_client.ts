/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  BoostProfile,
  BoostProfileInput,
  BoostRule,
  BoostRuleInput,
  DataStreamsBoostProfile,
  IndicesBoostProfile,
} from '../../common/types';

// Elasticsearch returns `prewarm` and `pinned` as "true" or "false".
type IndicesBoostProfileResponse = Omit<IndicesBoostProfile, 'prewarm' | 'pinned'> & {
  prewarm?: boolean | string;
  pinned?: boolean | string;
};

type BoostProfileResponse = IndicesBoostProfileResponse | DataStreamsBoostProfile;

const toBoolean = (value: boolean | string) => value === true || value === 'true';

// A field Elasticsearch leaves out stays out, for the form and details page to default.
const toProfile = (profile: BoostProfileResponse): BoostProfile => {
  if (profile.type !== 'indices') {
    return profile;
  }
  const { prewarm, pinned, ...rest } = profile;
  return {
    ...rest,
    ...(prewarm !== undefined && { prewarm: toBoolean(prewarm) }),
    ...(pinned !== undefined && { pinned: toBoolean(pinned) }),
  };
};

// The `_boost` list responses key each profile or rule by its name.
export const getBoostProfiles = async (client: ElasticsearchClient): Promise<BoostProfile[]> => {
  const profiles = await client.transport.request<Record<string, BoostProfileResponse>>({
    method: 'GET',
    path: '/_boost/profile',
  });
  return Object.values(profiles).map(toProfile);
};

export const getBoostRules = async (client: ElasticsearchClient): Promise<BoostRule[]> => {
  const rules = await client.transport.request<Record<string, BoostRule>>({
    method: 'GET',
    path: '/_boost/rule',
  });
  return Object.values(rules);
};

const resourceExists = async (client: ElasticsearchClient, path: string): Promise<boolean> => {
  try {
    await client.transport.request({ method: 'GET', path });
    return true;
  } catch (error) {
    if (error instanceof errors.ResponseError && error.statusCode === 404) {
      return false;
    }
    throw error;
  }
};

/** Whether Elasticsearch has a boost profile with this name. */
export const hasBoostProfile = (client: ElasticsearchClient, name: string): Promise<boolean> =>
  resourceExists(client, `/_boost/profile/${encodeURIComponent(name)}`);

/** Whether Elasticsearch has a boost rule with this name. */
export const hasBoostRule = (client: ElasticsearchClient, name: string): Promise<boolean> =>
  resourceExists(client, `/_boost/rule/${encodeURIComponent(name)}`);

/** Creates or overwrites the profile: Elasticsearch doesn't report a name already in use. */
export const putBoostProfile = async (
  client: ElasticsearchClient,
  { name, ...settings }: BoostProfileInput
): Promise<void> => {
  await client.transport.request({
    method: 'PUT',
    path: `/_boost/profile/${encodeURIComponent(name)}`,
    body: settings,
  });
};

/** Rejects a name already in use, unlike `putBoostRule`. */
export const createBoostRule = async (
  client: ElasticsearchClient,
  rule: BoostRuleInput
): Promise<void> => {
  await client.transport.request({
    method: 'POST',
    path: '/_boost/rule',
    body: rule,
  });
};

export const putBoostRule = async (
  client: ElasticsearchClient,
  { name, ...settings }: BoostRuleInput
): Promise<void> => {
  await client.transport.request({
    method: 'PUT',
    path: `/_boost/rule/${encodeURIComponent(name)}`,
    body: settings,
  });
};

export const deleteBoostRule = async (client: ElasticsearchClient, name: string): Promise<void> => {
  await client.transport.request({
    method: 'DELETE',
    path: `/_boost/rule/${encodeURIComponent(name)}`,
  });
};

/** Elasticsearch rejects deleting a profile that rules still use. */
export const deleteBoostProfile = async (
  client: ElasticsearchClient,
  name: string
): Promise<void> => {
  await client.transport.request({
    method: 'DELETE',
    path: `/_boost/profile/${encodeURIComponent(name)}`,
  });
};
