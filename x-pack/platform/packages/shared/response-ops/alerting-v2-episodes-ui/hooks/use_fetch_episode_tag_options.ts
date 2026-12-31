/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import type { ExpressionsStart } from '@kbn/expressions-plugin/public';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/public';
import type { HttpStart } from '@kbn/core-http-browser';
import type { TimeRange } from '@kbn/es-query';
import { fetchEpisodeTagOptions } from '../apis/fetch_episode_tag_options';
import { fetchRuleTagsSearch } from '../apis/fetch_rule_tags_search';
import { fetchFromV2AndSource } from '../utils/fetch_from_sources';
import {
  useAdditionalEpisodesDataSource,
  useQueryV2Source,
} from '../context/episode_data_source_context';
import { mergeTagOptions } from '../utils/merge_tag_options';
import { queryKeys } from '../query_keys';
import { useSpaceId } from './use_space_id';

export interface UseFetchEpisodeTagOptionsParams {
  services: { expressions: ExpressionsStart; spaces: SpacesPluginStart; http: HttpStart };
  timeRange?: TimeRange | null;
  /**
   * Text typed in the tags filter. Without it, the hook lists the tags set on alerts. With it,
   * the hook searches alert and rule tags that contain the text, ignoring case.
   */
  search?: string;
}

export interface EpisodeTagOptions {
  tags: string[];
  /** True when a tag source failed, so `tags` only holds those of the sources that answered. */
  isIncomplete: boolean;
}

/** Merges the tag searches that succeed, failing only when every search fails. */
const settleTagSearches = async (
  searches: Array<Promise<string[]>>
): Promise<EpisodeTagOptions> => {
  const results = await Promise.allSettled(searches);
  const failures = results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (failures.length === results.length) {
    throw failures[0].reason;
  }
  return {
    tags: results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])),
    isIncomplete: failures.length > 0,
  };
};

export const useFetchEpisodeTagOptions = ({
  services,
  timeRange,
  search,
}: UseFetchEpisodeTagOptionsParams) => {
  const additionalEpisodesDataSource = useAdditionalEpisodesDataSource();
  const queryV2Source = useQueryV2Source();
  const spaceId = useSpaceId(services.spaces);
  const trimmedSearch = search?.trim() || undefined;

  return useQuery({
    queryKey: queryKeys.tagOptions(
      spaceId,
      timeRange ?? undefined,
      additionalEpisodesDataSource?.id,
      queryV2Source,
      trimmedSearch
    ),
    queryFn: async ({ signal }): Promise<EpisodeTagOptions> => {
      const { v2, additional, errors } = await fetchFromV2AndSource({
        v2: () => {
          const alertTags = fetchEpisodeTagOptions({
            spaceId,
            search: trimmedSearch,
            services,
            abortSignal: signal,
          }).then((rows) => rows.map(({ tags }) => tags));
          if (!trimmedSearch) {
            return settleTagSearches([alertTags]);
          }
          const ruleTags = fetchRuleTagsSearch({
            http: services.http,
            search: trimmedSearch,
            abortSignal: signal,
          });
          return settleTagSearches([alertTags, ruleTags]);
        },
        source: additionalEpisodesDataSource,
        fromSource: (source) =>
          source.fetchTagOptions?.({
            services,
            timeRange,
            search: trimmedSearch,
            abortSignal: signal,
          }),
        queryV2Source,
      });

      return {
        tags: mergeTagOptions([...(v2?.tags ?? []), ...additional.flat()]),
        isIncomplete: errors.length > 0 || Boolean(v2?.isIncomplete),
      };
    },
  });
};
