/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nodeBuilder, nodeTypes, toKqlExpression } from '@kbn/es-query';
import type { HttpStart } from '@kbn/core-http-browser';
import type {
  FindRulesRequest,
  FindRulesResponse,
  RuleTagsResponse,
} from '@kbn/alerting-v2-schemas';
import {
  ALERTING_V2_INTERNAL_RULE_API_PATH,
  ALERTING_V2_RULE_API_PATH,
  MAX_TAG_LENGTH,
} from '@kbn/alerting-v2-constants';
import { isRuleForbiddenError } from '../utils/is_rule_forbidden_error';

export interface FetchRuleTagsSearchParams {
  http: HttpStart;
  search: string;
  abortSignal?: AbortSignal;
}

const buildExactRuleTagFilter = (tag: string): string =>
  toKqlExpression(
    nodeBuilder.and([
      nodeBuilder.is('kind', 'alert'),
      nodeBuilder.is('metadata.tags', nodeTypes.literal.buildNode(tag, true)),
    ])
  );

const hasRuleWithTag = async ({
  http,
  search,
  abortSignal,
}: FetchRuleTagsSearchParams): Promise<boolean> => {
  // Universal rule tags cannot exceed MAX_TAG_LENGTH, so a longer search text matches no rule.
  if (search.length > MAX_TAG_LENGTH) {
    return false;
  }
  const query: FindRulesRequest = { filter: buildExactRuleTagFilter(search), per_page: 1 };
  const { total } = await http.get<FindRulesResponse>(ALERTING_V2_RULE_API_PATH, {
    query,
    signal: abortSignal,
  });
  return total > 0;
};

/** Returns the tags of Universal alert rules containing `search` in any case, including one equal to it. */
export const fetchRuleTagsSearch = async ({
  http,
  search,
  abortSignal,
}: FetchRuleTagsSearchParams): Promise<string[]> => {
  try {
    // The most used matches can fill the response, so the exact tag is looked up apart.
    const [{ tags }, hasExactTag] = await Promise.all([
      http.get<RuleTagsResponse>(`${ALERTING_V2_INTERNAL_RULE_API_PATH}/tags`, {
        query: { search, kind: 'alert' },
        signal: abortSignal,
      }),
      hasRuleWithTag({ http, search, abortSignal }),
    ]);
    return hasExactTag && !tags.includes(search) ? [...tags, search] : tags;
  } catch (error) {
    // Without rules read, the tags filter still works on alert tags.
    if (isRuleForbiddenError(error)) {
      return [];
    }
    throw error;
  }
};
