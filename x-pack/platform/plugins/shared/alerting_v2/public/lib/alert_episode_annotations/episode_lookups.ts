/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core/public';
import { fetchRulesByIds } from '@kbn/alerting-v2-episodes-ui/apis/fetch_rules_by_ids';
import { fetchEpisodeInvestigations } from './fetch_episode_investigations';
import type { EpisodeLookups } from './episode_summary';

/**
 * Rule names and investigations for the click popover. Rule names are kept for the page (a
 * rename shows after a reload); investigations are read fresh on each click.
 */
export const createEpisodeLookups = (getHttp: () => Promise<HttpStart>): EpisodeLookups => {
  const ruleNameCache = new Map<string, string>();
  return {
    getRuleNames: async (ruleIds) => {
      const missing = ruleIds.filter((id) => !ruleNameCache.has(id));
      if (missing.length > 0) {
        const rules = await fetchRulesByIds({ http: await getHttp(), ids: missing });
        rules.forEach(({ id, metadata }) => ruleNameCache.set(id, metadata.name));
      }
      return Object.fromEntries(
        ruleIds.flatMap((id) => {
          const name = ruleNameCache.get(id);
          return name ? [[id, name]] : [];
        })
      );
    },
    getInvestigations: async (episodeIds) =>
      fetchEpisodeInvestigations(await getHttp(), episodeIds),
  };
};
