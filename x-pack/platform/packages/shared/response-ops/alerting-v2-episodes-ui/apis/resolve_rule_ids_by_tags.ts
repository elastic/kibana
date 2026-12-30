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

/**
 * Returns the IDs of every Universal alert rule whose tags include at least one of `tags`.
 * Each batch is held to the route's ID limit, but their union is not.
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

  // Batched to the route's tag cap.
  const idBatches = await Promise.all(
    chunk(resolvableTags, RESOLVE_RULE_IDS_BY_TAGS_MAX_TAGS).map(async (tagBatch) => {
      const { ids } = await http.post<ResolveRuleIdsByTagsResponse>(
        ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH,
        { body: JSON.stringify({ tags: tagBatch }), signal: abortSignal }
      );
      return ids;
    })
  );
  return [...new Set(idBatches.flat())];
};
