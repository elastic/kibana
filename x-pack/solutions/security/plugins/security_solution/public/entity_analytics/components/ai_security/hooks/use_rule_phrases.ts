/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { fetchRuleById } from '../../../../detection_engine/rule_management/api/api';
import { AI_AGENTS_QUERY_KEYS } from '../constants';
import { extractRulePhrases, PROMPT_FIELDS, type RulePhrase } from '../activity/rule_phrases';

export interface RulePhrases {
  readonly ruleName: string;
  readonly phrases: readonly RulePhrase[];
}

const RULE_DEFINITION_STALE_MS = 5 * 60_000;

/**
 * The phrase lists of the rules that alerted in a session, for the rules whose query matches a
 * prompt field by wildcard. A rule that can't be read, or has no such list, is left out.
 */
export const useRulePromptPhrases = (
  ruleUuids: readonly string[],
  fields: readonly string[] = PROMPT_FIELDS
) => {
  const ids = [...new Set(ruleUuids)].sort();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.rulePhrases, fields.join(','), ...ids],
    enabled: ids.length > 0,
    staleTime: RULE_DEFINITION_STALE_MS,
    queryFn: async ({ signal }): Promise<RulePhrases[]> => {
      const rules = await Promise.all(
        ids.map((id) => fetchRuleById({ id, signal }).catch(() => undefined))
      );
      return rules.flatMap((rule) => {
        const query = rule && 'query' in rule && typeof rule.query === 'string' ? rule.query : '';
        const phrases = extractRulePhrases(query, fields);
        return rule && phrases.length > 0 ? [{ ruleName: rule.name, phrases }] : [];
      });
    },
  });
};
