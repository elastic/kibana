/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TimeRange } from '@kbn/es-query';
import type { EpisodesFilterState, EpisodesSortState } from '@kbn/alerting-v2-common-queries';
export const queryKeys = {
  all: ['alert-episodes'] as const,
  actionsAll: () => [...queryKeys.all, 'actions'] as const,
  actions: (spaceId: string, episodeIds: string[]) =>
    [...queryKeys.actionsAll(), spaceId, ...episodeIds] as const,
  groupActionsAll: () => [...queryKeys.all, 'group-actions'] as const,
  groupActions: (spaceId: string, groupHashes: string[]) =>
    [...queryKeys.groupActionsAll(), spaceId, ...groupHashes] as const,
  actionsHistoryAll: () => [...queryKeys.all, 'actions-history'] as const,
  actionsHistory: (spaceId: string, episodeId: string, seriesId: string) =>
    [...queryKeys.actionsHistoryAll(), spaceId, episodeId, seriesId] as const,
  listAll: () => [...queryKeys.all, 'list'] as const,
  list: (
    spaceId: string,
    pageSize: number,
    filterState?: EpisodesFilterState,
    sortState?: EpisodesSortState,
    timeRange?: { from: string; to: string } | null,
    additionalSourceId?: string,
    queryV2Source?: boolean,
    extraSourceFields?: readonly string[]
  ) =>
    [
      ...queryKeys.listAll(),
      spaceId,
      pageSize,
      filterState,
      sortState,
      timeRange,
      additionalSourceId,
      queryV2Source,
      ...(extraSourceFields?.length ? [extraSourceFields] : []),
    ] as const,
  episodeAll: () => [...queryKeys.all, 'episode'] as const,
  episode: (spaceId: string, episodeId: string) =>
    [...queryKeys.episodeAll(), spaceId, episodeId] as const,
  episodeDataAll: () => [...queryKeys.all, 'episode-data'] as const,
  episodeData: (spaceId: string, episodeId: string) =>
    [...queryKeys.episodeDataAll(), spaceId, episodeId] as const,
  // `batch` keeps a single id list apart from `episodeData`, which caches another shape.
  episodesData: (spaceId: string, episodeIds: string[]) =>
    [...queryKeys.episodeDataAll(), spaceId, 'batch', ...episodeIds] as const,
  episodeEventsAll: () => [...queryKeys.all, 'episode-events'] as const,
  episodeEvents: (spaceId: string, episodeId: string) =>
    [...queryKeys.episodeEventsAll(), spaceId, episodeId] as const,
  episodeCollapsedEvents: (spaceId: string, episodeId: string) =>
    [...queryKeys.episodeEvents(spaceId, episodeId), 'collapsed'] as const,
  episodeFlappingAll: () => [...queryKeys.all, 'episode-flapping'] as const,
  episodeFlapping: (spaceId: string, episodeId: string) =>
    [...queryKeys.episodeFlappingAll(), spaceId, episodeId] as const,
  episodeTrendAll: () => [...queryKeys.all, 'episode-trend'] as const,
  episodeTrend: (spaceId: string, episodeId: string, metricLabels: string[]) =>
    [...queryKeys.episodeTrendAll(), spaceId, episodeId, ...metricLabels] as const,
  relatedSameGroupEpisodes: (
    spaceId: string,
    scopeKey: string,
    groupHash: string,
    pageSize: number
  ) =>
    [
      ...queryKeys.all,
      'related-episodes-same-group',
      spaceId,
      scopeKey,
      groupHash,
      pageSize,
    ] as const,
  relatedOtherEpisodes: (
    spaceId: string,
    scopeKey: string,
    pageSize: number,
    currentGroupKey: string,
    excludeEpisodeId: string
  ) =>
    [
      ...queryKeys.all,
      'related-episodes-other',
      spaceId,
      scopeKey,
      pageSize,
      currentGroupKey,
      excludeEpisodeId,
    ] as const,
  tagOptionsAll: () => [...queryKeys.all, 'tag-options'] as const,
  tagOptions: (
    spaceId: string,
    timeRange?: { from: string; to: string } | null,
    additionalSourceId?: string,
    queryV2Source?: boolean,
    search?: string
  ) =>
    [
      ...queryKeys.tagOptionsAll(),
      spaceId,
      timeRange,
      additionalSourceId,
      queryV2Source,
      ...(search ? [search] : []),
    ] as const,
  connectorSourcesAll: () => [...queryKeys.all, 'connector-sources'] as const,
  connectorSources: (
    spaceId: string,
    timeRange?: { from: string; to: string } | null,
    queryV2Source?: boolean
  ) => [...queryKeys.connectorSourcesAll(), spaceId, timeRange, queryV2Source] as const,
  tagRuleIdsAll: () => [...queryKeys.all, 'tag-rule-ids'] as const,
  tagRuleIds: (spaceId: string, normalizedTags: readonly string[]) =>
    [...queryKeys.tagRuleIdsAll(), spaceId, ...normalizedTags] as const,
  tagSuggestionsAll: () => [...queryKeys.all, 'tag-suggestions'] as const,
  tagSuggestions: (spaceId: string) => [...queryKeys.tagSuggestionsAll(), spaceId] as const,
  conditionFieldNames: (sourceId: string, ruleTypeIds: string[]) =>
    [...queryKeys.all, 'condition-field-names', sourceId, [...ruleTypeIds].sort()] as const,
  ruleEventFields: () => [...queryKeys.all, 'rule-event-fields'] as const,
  additionalSearchFields: (sourceId?: string) =>
    [...queryKeys.all, 'additional-search-fields', sourceId] as const,
  assigneeSuggestions: (searchTerm: string) =>
    [...queryKeys.all, 'assignee-suggestions', searchTerm] as const,
  bulkGetProfiles: (uids: string[]) => [...queryKeys.all, 'bulk-get-profiles', ...uids] as const,
  fetchRule: (id: string) => [...queryKeys.all, 'fetch-rule', id] as const,
  fetchSourceRule: (sourceId: string, id: string) =>
    [...queryKeys.all, 'fetch-source-rule', sourceId, id] as const,
  histogramAll: () => [...queryKeys.all, 'histogram'] as const,
  histogram: (
    spaceId: string | undefined,
    filterState: EpisodesFilterState,
    timeRange: TimeRange | undefined,
    breakdownField: string | undefined,
    bucketInterval: string,
    additionalSourceId?: string,
    queryV2Source?: boolean
  ) =>
    [
      ...queryKeys.histogramAll(),
      spaceId,
      filterState,
      timeRange,
      breakdownField,
      bucketInterval,
      additionalSourceId,
      queryV2Source,
    ] as const,
  currentUserProfile: () => [...queryKeys.all, 'current-user-profile'] as const,
  kpisAll: () => [...queryKeys.all, 'kpis'] as const,
  kpis: (
    spaceId: string,
    filterState?: EpisodesFilterState,
    timeRange?: { from: string; to: string } | null,
    currentUserUid?: string,
    additionalSourceId?: string,
    queryV2Source?: boolean
  ) =>
    [
      ...queryKeys.kpisAll(),
      spaceId,
      filterState,
      timeRange,
      currentUserUid,
      additionalSourceId,
      queryV2Source,
    ] as const,
};
