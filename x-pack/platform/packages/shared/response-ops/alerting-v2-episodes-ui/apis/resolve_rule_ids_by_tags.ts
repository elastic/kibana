/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';
import { chunk } from 'lodash';
import {
  RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS,
  RULE_TAG_RESOLUTION_MAX_IDS,
  type ResolveRuleIdsByTagsResponse,
} from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH,
  MAX_TAG_LENGTH,
} from '@kbn/alerting-v2-constants';

export interface ResolveRuleIdsByTagsParams {
  http: HttpStart;
  tags: string[];
  abortSignal?: AbortSignal;
}

/** Thrown when the resolved rule IDs exceed RULE_TAG_RESOLUTION_MAX_IDS. */
export class RuleTagResolutionLimitError extends Error {
  public readonly name = 'RuleTagResolutionLimitError';

  constructor(
    public readonly matchCount: number,
    public readonly limit: number
  ) {
    super(`Tags match ${matchCount} rules, exceeding the maximum of ${limit}.`);
  }
}

/**
 * Returns the IDs of every Universal alert rule whose tags include at least one of `tags`.
 * Requests are batched to the route's tag cap, and more than RULE_TAG_RESOLUTION_MAX_IDS
 * merged IDs are rejected the same way the route rejects a single over-limit request.
 */
export const resolveRuleIdsByTags = async ({
  http,
  tags,
  abortSignal,
}: ResolveRuleIdsByTagsParams): Promise<string[]> => {
  // Universal rule tags cannot exceed MAX_TAG_LENGTH, so longer tags never resolve to a rule.
  const resolvableTags = tags.filter((tag) => tag.length <= MAX_TAG_LENGTH);
  if (resolvableTags.length === 0) {
    return [];
  }

  const idBatches = await Promise.all(
    chunk(resolvableTags, RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS).map(async (tagBatch) => {
      const { ids } = await http.post<ResolveRuleIdsByTagsResponse>(
        ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH,
        { body: JSON.stringify({ tags: tagBatch }), signal: abortSignal }
      );
      return ids;
    })
  );
  const ids = [...new Set(idBatches.flat())];
  if (ids.length > RULE_TAG_RESOLUTION_MAX_IDS) {
    throw new RuleTagResolutionLimitError(ids.length, RULE_TAG_RESOLUTION_MAX_IDS);
  }
  return ids;
};
