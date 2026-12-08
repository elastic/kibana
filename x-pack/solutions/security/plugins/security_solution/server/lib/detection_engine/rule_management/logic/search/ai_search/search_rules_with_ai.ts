/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import { RULE_AI_SEARCH_MAX_FILTERED_RULES } from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../find_rules';
import { RuleAiSearchError } from './errors';
import { readRuleSearchMarker } from './rule_search_index';
import { cutByScore, rankRules, rerankRules } from './rule_search_query';
import type { RankedRule, ScoredRule } from './rule_search_query';

export interface SearchRulesWithAiParams {
  /** Reads the index and calls the reranker as `kibana_system`. */
  esClient: ElasticsearchClient;
  /** The rules client of the user: it decides which rules exist, the filters and permissions. */
  rulesClient: RulesClient;
  spaceId: string;
  term: string;
  /** The KQL filter of the request. */
  filter?: string;
  /** Rule ids that another filter selected, such as the gap filter of the Rules table. */
  filterRuleIds?: string[];
  /** The fields to load for each rule. */
  fields?: string[];
  logger: Logger;
}

/**
 * One AI search in a space where AI search is on:
 * 1. The marker of the space must say that the first sync is complete.
 * 2. With a filter, the rules client returns the ids of the matching rules (10,000 at most).
 * 3. One request on the index: full-text and vector search, merged by rank. Best 50.
 * 4. The rules client loads these rules as the user. A rule that the user cannot read drops out.
 * 5. The reranker scores the loaded rules, and the score cut keeps the relevant ones.
 * Returns the relevant rules, best first. Throws a `RuleAiSearchError` when the search cannot run.
 */
export const searchRulesWithAi = async ({
  esClient,
  rulesClient,
  spaceId,
  term,
  filter,
  filterRuleIds,
  fields,
  logger,
}: SearchRulesWithAiParams): Promise<RuleAlertType[]> => {
  let marker;
  try {
    marker = await readRuleSearchMarker(esClient, spaceId);
  } catch (error) {
    logger.warn(`AI search could not read the marker of space [${spaceId}]: ${error.message}`);
    throw new RuleAiSearchError('index_failed');
  }
  if (marker?.first_sync_complete !== true) {
    throw new RuleAiSearchError('first_sync_running');
  }
  if (filterRuleIds?.length === 0) {
    return [];
  }

  let filteredRuleIds: string[] | undefined;
  if (filter || filterRuleIds) {
    const filtered = await findRules({
      rulesClient,
      filter,
      ruleIds: filterRuleIds,
      fields: ['updatedAt'],
      page: 1,
      perPage: RULE_AI_SEARCH_MAX_FILTERED_RULES,
      sortField: undefined,
      sortOrder: undefined,
    });
    if (filtered.total > RULE_AI_SEARCH_MAX_FILTERED_RULES) {
      throw new RuleAiSearchError('too_many_filtered_rules');
    }
    filteredRuleIds = filtered.data.map(({ id }) => id);
    if (filteredRuleIds.length === 0) {
      return [];
    }
  }

  let ranked: RankedRule[];
  try {
    ranked = await rankRules({ esClient, spaceId, term, filteredRuleIds });
  } catch (error) {
    logger.warn(`AI search request of space [${spaceId}] failed: ${error.message}`);
    throw new RuleAiSearchError('index_failed');
  }
  if (ranked.length === 0) {
    return [];
  }

  // The load comes before the rerank: a document of a deleted rule must not raise the score cut
  // and push a live rule out.
  const found = await findRules({
    rulesClient,
    filter,
    ruleIds: ranked.map(({ ruleId }) => ruleId),
    fields,
    page: 1,
    perPage: ranked.length,
    sortField: undefined,
    sortOrder: undefined,
  });
  const rulesById = new Map(found.data.map((rule) => [rule.id, rule]));
  const existing = ranked.filter(({ ruleId }) => rulesById.has(ruleId));
  if (existing.length === 0) {
    return [];
  }

  let kept: ScoredRule[];
  try {
    kept = cutByScore(await rerankRules({ esClient, term, ranked: existing }));
  } catch (error) {
    logger.warn(`AI search reranker of space [${spaceId}] failed: ${error.message}`);
    throw new RuleAiSearchError('rerank_failed');
  }
  return kept.flatMap(({ ruleId }) => rulesById.get(ruleId) ?? []);
};
