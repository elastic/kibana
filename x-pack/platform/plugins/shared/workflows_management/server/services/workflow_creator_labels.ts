/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import pMap from 'p-map';
import type { UserProfileUserInfo } from '@kbn/core/server';
import type { WorkflowAggsDto } from '@kbn/workflows';

import type { WorkflowSearchDeps } from './types';

// UIAM (Serverless) usernames are numeric user ids.
const NUMERIC_USERNAME = /^\d+$/;
const SUGGEST_CONCURRENCY = 5;

export const CREATOR_SUB_AGGS: Record<string, estypes.AggregationsAggregationContainer> = {
  owner_id: { terms: { field: 'owner_id', size: 1 } },
};

interface CreatorAggBucket {
  key: string | number | boolean;
  doc_count: number;
  owner_id?: { buckets: Array<{ key: string }> };
}

type CreatorLabelDeps = Pick<WorkflowSearchDeps, 'userProfile' | 'logger'>;

interface Creator {
  username: string;
  docCount: number;
  name: string;
  email?: string;
}

const getDisplayName = ({ full_name: fullName, email, username }: UserProfileUserInfo): string =>
  fullName || email || username;

const getUsersByProfileUid = async (
  { userProfile, logger }: CreatorLabelDeps,
  uids: Set<string>
): Promise<Map<string, UserProfileUserInfo>> => {
  if (uids.size === 0) {
    return new Map();
  }
  try {
    const profiles = await userProfile.bulkGet({ uids });
    return new Map(profiles.map(({ uid, user }) => [uid, user]));
  } catch (error) {
    logger.debug(`Failed to resolve workflow creator profiles: ${error.message}`);
    return new Map();
  }
};

const findUserByUsername = async (
  { userProfile, logger }: CreatorLabelDeps,
  username: string
): Promise<UserProfileUserInfo | undefined> => {
  try {
    const profiles = await userProfile.suggest({ name: username });
    const matches = profiles.filter(({ user }) => user.username === username);
    return matches.length === 1 ? matches[0].user : undefined;
  } catch (error) {
    logger.debug(`Failed to suggest workflow creator profile: ${error.message}`);
    return undefined;
  }
};

/**
 * Maps `createdBy` buckets, labelling numeric (UIAM) usernames with the creator's display name. The
 * key stays the username, so filtering is unchanged. The owner profile counts only when its
 * username is the creator's, because making an older workflow private sets another user as owner.
 * Creators that share a name also get their email, so they can be told apart.
 */
export const labelCreatorBuckets = async (
  deps: CreatorLabelDeps,
  buckets: CreatorAggBucket[]
): Promise<WorkflowAggsDto[string]> => {
  const uiamBuckets = buckets.filter(({ key }) => NUMERIC_USERNAME.test(String(key)));
  const usersByUid = await getUsersByProfileUid(
    deps,
    new Set(uiamBuckets.flatMap(({ owner_id: owner }) => owner?.buckets[0]?.key ?? []))
  );

  const creators = await pMap(
    buckets,
    async ({ key, doc_count: docCount, owner_id: owner }): Promise<Creator> => {
      const username = String(key);
      if (!NUMERIC_USERNAME.test(username)) {
        return { username, docCount, name: username };
      }
      const ownerUid = owner?.buckets[0]?.key;
      const ownerUser = ownerUid ? usersByUid.get(ownerUid) : undefined;
      const user =
        ownerUser?.username === username ? ownerUser : await findUserByUsername(deps, username);
      return {
        username,
        docCount,
        name: user ? getDisplayName(user) : username,
        email: user?.email,
      };
    },
    { concurrency: SUGGEST_CONCURRENCY }
  );

  const nameCounts = new Map<string, number>();
  creators.forEach(({ name }) => nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1));

  return creators.map(({ username, docCount, name, email }) => ({
    key: username,
    label: (nameCounts.get(name) ?? 0) > 1 && email && email !== name ? `${name} (${email})` : name,
    doc_count: docCount,
  }));
};
