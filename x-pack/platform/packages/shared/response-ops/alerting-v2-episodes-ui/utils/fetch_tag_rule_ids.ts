/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { QueryClient } from '@kbn/react-query';
import type { HttpStart, IHttpFetchError } from '@kbn/core-http-browser';
import {
  RULE_TAG_RESOLUTION_LIMIT_EXCEEDED_CODE,
  RULE_TAG_RESOLUTION_MAX_IDS,
  type ErrorResponse,
} from '@kbn/alerting-v2-schemas';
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

/** The selected tags match more rules than the alerts queries can filter on, so none run. */
export class TagRuleIdsLimitError extends Error {
  constructor() {
    super(
      i18n.translate('xpack.alertingV2EpisodesUi.tagRuleIds.limitExceededError', {
        defaultMessage:
          'The selected tags match more than {limit, number} rules. Select fewer or more specific tags.',
        values: { limit: RULE_TAG_RESOLUTION_MAX_IDS },
      })
    );
    this.name = 'TagRuleIdsLimitError';
  }
}

const isLimitExceededResponse = (error: unknown): boolean =>
  (error as IHttpFetchError<ErrorResponse> | undefined)?.body?.code ===
  RULE_TAG_RESOLUTION_LIMIT_EXCEEDED_CODE;

const resolveWithinLimit = async (
  http: HttpStart,
  tags: string[],
  abortSignal: AbortSignal | undefined
): Promise<string[]> => {
  try {
    const ids = await resolveRuleIdsByTags({ http, tags, abortSignal });
    if (ids.length > RULE_TAG_RESOLUTION_MAX_IDS) {
      throw new TagRuleIdsLimitError();
    }
    return ids;
  } catch (error) {
    // Without rules read, the tags filter keeps matching alert tags only.
    if (isRuleForbiddenError(error)) {
      return [];
    }
    if (isLimitExceededResponse(error)) {
      throw new TagRuleIdsLimitError();
    }
    throw error;
  }
};

export interface FetchTagRuleIdsParams {
  queryClient: QueryClient;
  spaceId: string;
  tags?: readonly string[] | null;
  http: HttpStart;
  /** The caller's signal: once aborted, the caller gets no IDs and must not start its search. */
  abortSignal?: AbortSignal;
}

/**
 * Resolves the selected tags to Universal rule IDs through the query cache, sharing one request.
 * Throws {@link TagRuleIdsLimitError} when the tags match more rules than the limit.
 */
export const fetchTagRuleIds = async ({
  queryClient,
  spaceId,
  tags,
  http,
  abortSignal,
}: FetchTagRuleIdsParams): Promise<string[]> => {
  const normalizedTags = normalizeSelectedTags(tags);
  if (normalizedTags.length === 0) {
    return [];
  }

  const ids = await queryClient.fetchQuery({
    queryKey: queryKeys.tagRuleIds(spaceId, normalizedTags),
    queryFn: ({ signal }) => resolveWithinLimit(http, normalizedTags, signal),
    staleTime: TAG_RULE_IDS_STALE_TIME_MS,
  });
  // The shared resolution outlives a caller that was cancelled meanwhile.
  abortSignal?.throwIfAborted();
  return ids;
};
