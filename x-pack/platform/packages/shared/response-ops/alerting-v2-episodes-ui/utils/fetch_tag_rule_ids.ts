/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryClient } from '@kbn/react-query';
import type { HttpStart } from '@kbn/core-http-browser';
import { resolveRuleIdsByTags } from '../apis/resolve_rule_ids_by_tags';
import { queryKeys } from '../query_keys';
import { isRuleForbiddenError } from './is_rule_forbidden_error';

/**
 * Long enough for the list, KPI and histogram queries of one refresh to share a single
 * resolution, short enough that a later refresh picks up edited rule tags.
 */
export const TAG_RULE_IDS_STALE_TIME_MS = 5_000;

/** Drops empty values, dedupes and sorts selected tags, untrimmed since rule tags match exactly. */
export const normalizeSelectedTags = (tags?: readonly string[] | null): string[] =>
  [...new Set((tags ?? []).filter(Boolean))].sort();

export interface FetchTagRuleIdsParams {
  queryClient: QueryClient;
  spaceId: string;
  tags?: readonly string[] | null;
  http: HttpStart;
}

/** Resolves the selected tags to Universal rule IDs through the query cache, sharing one request. */
export const fetchTagRuleIds = async ({
  queryClient,
  spaceId,
  tags,
  http,
}: FetchTagRuleIdsParams): Promise<string[]> => {
  const normalizedTags = normalizeSelectedTags(tags);
  if (normalizedTags.length === 0) {
    return [];
  }

  return queryClient.fetchQuery({
    queryKey: queryKeys.tagRuleIds(spaceId, normalizedTags),
    queryFn: async ({ signal }) => {
      try {
        return await resolveRuleIdsByTags({ http, tags: normalizedTags, abortSignal: signal });
      } catch (error) {
        // Without rules read, the tags filter keeps matching alert tags only.
        if (isRuleForbiddenError(error)) {
          return [];
        }
        throw error;
      }
    },
    staleTime: TAG_RULE_IDS_STALE_TIME_MS,
  });
};
