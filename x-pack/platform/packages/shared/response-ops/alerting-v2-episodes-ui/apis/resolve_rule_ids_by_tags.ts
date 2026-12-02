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

/** Returns the IDs of every Universal alert rule whose tags include at least one of `tags`. */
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

  // Batched to the route's tag cap; the merged IDs are held to the same limit as one request.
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
    throw new Error(
      `Tags match ${ids.length} rules, exceeding the maximum of ${RULE_TAG_RESOLUTION_MAX_IDS}.`
    );
  }
  return ids;
};
