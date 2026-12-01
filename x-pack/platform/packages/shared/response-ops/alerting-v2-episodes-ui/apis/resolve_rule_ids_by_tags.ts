/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';
import type { ResolveRuleIdsByTagsResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH } from '@kbn/alerting-v2-constants';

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
  const { ids } = await http.post<ResolveRuleIdsByTagsResponse>(
    ALERTING_V2_INTERNAL_RULE_RESOLVE_IDS_BY_TAGS_API_PATH,
    { body: JSON.stringify({ tags }), signal: abortSignal }
  );
  return ids;
};
