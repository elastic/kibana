/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERT_SEVERITY_MAJOR,
  ALERT_SEVERITY_MINOR,
  ALERT_SEVERITY_WARNING,
  getRuleDetailsRoute,
  STACK_MANAGEMENT_RULES_HOST,
  type LocatorHost,
} from '@kbn/rule-data-utils';
import type { EpisodeDataSource, SeverityExtension } from '../types/episode_data_source';
import { classicActionExtensions, getActionContext } from './action_extensions';
import { createClassicDiscoverExtension } from './discover_extension';
import { STACK_DISCOVER_LINK_RESOLVERS } from './utils/get_classic_alert_discover_target';
import type { AlertDiscoverLinkResolvers } from '../utils/discover_href_for_alert';
import {
  EPISODE_SEVERITY_WARNING_LABEL,
  EPISODE_SEVERITY_MINOR_LABEL,
  EPISODE_SEVERITY_MAJOR_LABEL,
} from '../components/severity/translations';
import { getSeveritySortRank } from '../components/severity/severity_utils';
import { fetchClassicAlertsAsEpisodes } from './apis/fetch_classic_episodes';
import { fetchClassicAlertsHistogram } from './apis/fetch_classic_histogram';
import { fetchClassicAlertsKpis } from './apis/fetch_classic_kpis';
import { fetchClassicAlertsTags } from './apis/fetch_classic_tags';
import { ELASTIC_SOURCE_ICON, CLASSIC_SOURCE_LABEL } from '../source_labels';
import { resolveClassicRules } from './apis/resolve_classic_rules';
import { fetchClassicSearchFields } from './apis/fetch_classic_search_fields';
import { CLASSIC_EPISODE_SOURCE_ID } from './constants';
import { classicAlertQueryKeys } from './query_keys';
import { useClassicWriteAccess } from './use_classic_write_access';

export const CLASSIC_SEVERITY_EXTENSIONS: SeverityExtension[] = [
  {
    value: ALERT_SEVERITY_WARNING,
    label: EPISODE_SEVERITY_WARNING_LABEL,
    color: 'warning',
    sortRank: getSeveritySortRank(ALERT_SEVERITY_WARNING),
  },
  {
    value: ALERT_SEVERITY_MINOR,
    label: EPISODE_SEVERITY_MINOR_LABEL,
    color: 'neutral',
    sortRank: getSeveritySortRank(ALERT_SEVERITY_MINOR),
  },
  {
    value: ALERT_SEVERITY_MAJOR,
    label: EPISODE_SEVERITY_MAJOR_LABEL,
    color: 'risk',
    sortRank: getSeveritySortRank(ALERT_SEVERITY_MAJOR),
  },
];

export interface CreateClassicEpisodeSourceOptions {
  ruleTypeIds: string[];
  host?: LocatorHost;
  /** Discover resolvers for the host's rule types, added to the stack resolvers (host wins per rule type). */
  discoverLinkResolvers?: AlertDiscoverLinkResolvers;
}

export const createClassicEpisodeSource = ({
  ruleTypeIds,
  host = STACK_MANAGEMENT_RULES_HOST,
  discoverLinkResolvers,
}: CreateClassicEpisodeSourceOptions): EpisodeDataSource => ({
  id: CLASSIC_EPISODE_SOURCE_ID,
  label: CLASSIC_SOURCE_LABEL,
  icon: ELASTIC_SOURCE_ICON,
  queryKeyPrefix: classicAlertQueryKeys.all(),

  severityExtensions: CLASSIC_SEVERITY_EXTENSIONS,

  fetchEpisodes: ({
    services,
    pageSize,
    filterState,
    sortState,
    timeRange,
    extraSourceFields,
    abortSignal,
  }) =>
    fetchClassicAlertsAsEpisodes({
      ruleTypeIds,
      services,
      pageSize,
      filterState,
      sortState,
      severityExtensions: CLASSIC_SEVERITY_EXTENSIONS,
      timeRange,
      extraSourceFields,
      abortSignal,
    }),

  fetchKpis: async ({ services, filterState, timeRange, abortSignal }) => {
    const kpis = await fetchClassicAlertsKpis({
      ruleTypeIds,
      services,
      filterState,
      timeRange,
      abortSignal,
    });

    return {
      ...kpis,
      assigned_to_me: 0,
      unassigned: kpis.alerts_count,
    };
  },

  fetchHistogram: ({
    services,
    filterState,
    timeRange,
    breakdownField,
    buckets,
    nowMs,
    abortSignal,
  }) =>
    fetchClassicAlertsHistogram({
      ruleTypeIds,
      services,
      filterState,
      timeRange,
      breakdownField,
      buckets,
      nowMs,
      abortSignal,
    }),

  fetchTagOptions: ({ services, timeRange, search, abortSignal }) =>
    fetchClassicAlertsTags({ ruleTypeIds, services, timeRange, search, abortSignal }),

  resolveRules: ({ services, ids }) => resolveClassicRules({ ids, services }),

  fetchSearchFields: ({ services, abortSignal, ruleTypeIds: scopedRuleTypeIds }) =>
    fetchClassicSearchFields({
      ruleTypeIds: scopedRuleTypeIds?.length ? scopedRuleTypeIds : ruleTypeIds,
      services,
      abortSignal,
    }),

  actionExtensions: [
    ...classicActionExtensions,
    createClassicDiscoverExtension({
      resolvers: { ...STACK_DISCOVER_LINK_RESOLVERS, ...discoverLinkResolvers },
    }),
  ],

  useWriteAccess: useClassicWriteAccess,

  supportsConditionalSnooze: true,

  getRuleTypeIds: (episodes) => {
    const ids = new Set<string>();
    for (const episode of episodes) {
      const { ruleTypeId } = getActionContext(episode);
      if (ruleTypeId) ids.add(ruleTypeId);
    }
    return [...ids];
  },

  getRuleDetailsHref: (ruleId) =>
    `${host.appBasePath ?? `/app/${host.app}`}${host.pathPrefix}${getRuleDetailsRoute(ruleId)}`,
});
