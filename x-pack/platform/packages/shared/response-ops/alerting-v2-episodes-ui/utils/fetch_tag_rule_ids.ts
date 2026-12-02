/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryClient } from '@kbn/react-query';
import type { HttpStart } from '@kbn/core-http-browser';
import { chunk } from 'lodash';
import { MAX_TAG_LENGTH } from '@kbn/alerting-v2-constants';
import { i18n } from '@kbn/i18n';
import {
  RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
  RULE_TAG_RESOLUTION_MAX_IDS,
} from '@kbn/alerting-v2-schemas';
import { resolveRuleIdsByTags } from '../apis/resolve_rule_ids_by_tags';
import { queryKeys } from '../query_keys';
import { isRuleForbiddenError } from './is_rule_forbidden_error';

/**
 * Long enough for the list, KPI and histogram queries of one refresh to share a single
 * resolution, short enough that a later refresh picks up edited rule tags.
 */
export const TAG_RULE_IDS_STALE_TIME_MS = 5_000;

/** Trims, drops empty values, dedupes and sorts selected tags so equal selections share a key. */
export const normalizeSelectedTags = (tags?: readonly string[] | null): string[] =>
  [...new Set((tags ?? []).map((tag) => tag.trim()).filter(Boolean))].sort();

export interface FetchTagRuleIdsParams {
  queryClient: QueryClient;
  spaceId: string;
  tags?: readonly string[] | null;
  http: HttpStart;
}

const getTooManyRulesMessage = (matchCount: number): string =>
  i18n.translate('xpack.alertingV2EpisodesUi.tagFilter.tooManyRulesError', {
    defaultMessage:
      'The selected tags match {matchCount} rules, more than the maximum of {limit}. Select fewer or more specific tags.',
    values: { matchCount, limit: RULE_TAG_RESOLUTION_MAX_IDS },
  });

const resolveInChunks = async ({
  http,
  tags,
  signal,
}: {
  http: HttpStart;
  tags: string[];
  signal?: AbortSignal;
}): Promise<string[]> => {
  try {
    const idChunks = await Promise.all(
      chunk(tags, RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS).map((tagChunk) =>
        resolveRuleIdsByTags({ http, tags: tagChunk, abortSignal: signal })
      )
    );
    return [...new Set(idChunks.flat())];
  } catch (error) {
    if (isRuleForbiddenError(error)) {
      return [];
    }
    throw error;
  }
};

/**
 * Resolves the selected tags to the Universal rules that carry them, through the query cache so
 * concurrent callers share one request. A user who cannot read rules gets no IDs, which leaves
 * the tags filter matching alert tags only.
 */
export const fetchTagRuleIds = async ({
  queryClient,
  spaceId,
  tags,
  http,
}: FetchTagRuleIdsParams): Promise<string[]> => {
  // Universal rule tags cannot exceed MAX_TAG_LENGTH, so longer tags never resolve to a rule.
  const resolvableTags = normalizeSelectedTags(tags).filter((tag) => tag.length <= MAX_TAG_LENGTH);
  if (resolvableTags.length === 0) {
    return [];
  }

  return queryClient.fetchQuery({
    queryKey: queryKeys.tagRuleIds(spaceId, resolvableTags),
    queryFn: async ({ signal }) => {
      const ids = await resolveInChunks({ http, tags: resolvableTags, signal });
      if (ids.length > RULE_TAG_RESOLUTION_MAX_IDS) {
        throw new Error(getTooManyRulesMessage(ids.length));
      }
      return ids;
    },
    staleTime: TAG_RULE_IDS_STALE_TIME_MS,
  });
};
