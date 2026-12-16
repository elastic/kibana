/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSourceEpisode, type AlertEpisode } from '../queries/episodes_query';

type RulesById = Readonly<Record<string, { metadata?: { tags?: string[] } } | undefined>>;

/** Returns the distinct rule tags the tags filter matches for the listed alerts. */
export const getListedRuleTags = (
  episodes: readonly AlertEpisode[],
  rulesById: RulesById
): string[] => {
  // Source alerts match the rule tags stored on them; native alerts their rule's current tags.
  const tags = episodes.flatMap((episode) =>
    isSourceEpisode(episode)
      ? (episode.source_rule_tags ?? [])
      : (rulesById[episode['rule.id']]?.metadata?.tags ?? [])
  );
  return [...new Set(tags)];
};
