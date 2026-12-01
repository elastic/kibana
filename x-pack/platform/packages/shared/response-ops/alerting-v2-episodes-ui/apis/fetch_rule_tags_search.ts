/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpStart } from '@kbn/core-http-browser';
import type { RuleTagsResponse } from '@kbn/alerting-v2-schemas';
import { ALERTING_V2_INTERNAL_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { isRuleForbiddenError } from '../utils/is_rule_forbidden_error';

export interface FetchRuleTagsSearchParams {
  http: HttpStart;
  search: string;
  abortSignal?: AbortSignal;
}

/**
 * Returns the tags of Universal alert rules that start with `search`. A user who cannot read
 * rules gets no tags instead of an error, since the tags filter still works on alert tags.
 */
export const fetchRuleTagsSearch = async ({
  http,
  search,
  abortSignal,
}: FetchRuleTagsSearchParams): Promise<string[]> => {
  try {
    const { tags } = await http.get<RuleTagsResponse>(
      `${ALERTING_V2_INTERNAL_RULE_API_PATH}/tags`,
      {
        query: { search, kind: 'alert' },
        signal: abortSignal,
      }
    );
    return tags;
  } catch (error) {
    if (isRuleForbiddenError(error)) {
      return [];
    }
    throw error;
  }
};
