/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import { isConvertedProfileName } from '../../../common/profiles';
import { isDefaultRule } from '../../../common/rules';
import type { BoostProfile, BoostProfileType, BoostRule } from '../../../common/types';
import { getBoostProfiles, getBoostRules } from '../boost_client';
import { searchBoostSchema } from './schema';
import type { DefaultProfileKind, SearchBoostTelemetry } from './types';

const toDefaultKind = (profile: BoostProfile | undefined): DefaultProfileKind => {
  if (!profile) {
    return 'none';
  }
  if (isConvertedProfileName(profile.name)) {
    return 'converted';
  }
  return profile.is_builtin ? 'builtin' : 'custom';
};

export const collectSearchBoostTelemetry = (
  profiles: BoostProfile[],
  rules: BoostRule[]
): SearchBoostTelemetry => {
  const profilesByName = new Map(profiles.map((profile) => [profile.name, profile]));

  const counts: Record<BoostProfileType, number> = { indices: 0, data_streams: 0 };
  const defaults: Partial<Record<BoostProfileType, BoostProfile>> = {};

  for (const rule of rules) {
    const profile = profilesByName.get(rule.boost_profile);
    if (!profile) {
      continue;
    }
    counts[profile.type]++;
    if (isDefaultRule(rule)) {
      defaults[profile.type] = profile;
    }
  }

  return {
    default_profiles: {
      indices: toDefaultKind(defaults.indices),
      data_streams: toDefaultKind(defaults.data_streams),
    },
    indices_rules: { count: counts.indices },
    data_streams_rules: { count: counts.data_streams },
  };
};

/** Sends a periodic snapshot of the boost configuration, read with the Kibana system user. */
export const registerSearchBoostUsageCollector = (
  usageCollection: UsageCollectionSetup,
  logger: Logger
) => {
  usageCollection.registerCollector(
    usageCollection.makeUsageCollector<SearchBoostTelemetry>({
      type: 'search_boost',
      isReady: () => true,
      schema: searchBoostSchema,
      fetch: async ({ esClient }: { esClient: ElasticsearchClient }) => {
        try {
          const [profiles, rules] = await Promise.all([
            getBoostProfiles(esClient),
            getBoostRules(esClient),
          ]);
          return collectSearchBoostTelemetry(profiles, rules);
        } catch (error) {
          logger.error(`Failed to collect Search boost telemetry: ${error.message}`);
          throw error;
        }
      },
    })
  );
};
