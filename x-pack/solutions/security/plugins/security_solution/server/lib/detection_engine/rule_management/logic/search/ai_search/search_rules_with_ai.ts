/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import {
  RULE_AI_SEARCH_MAX_FILTERED_RULES,
  RULE_AI_SEARCH_TIMEOUT_MS,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../find_rules';
import { RuleAiSearchError } from './errors';
import { RULE_SEARCH_INDEX, RULE_SEARCH_RERANK_MODEL } from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

/**
 * A new reranker needs a new value. With `.jina-reranker-v3.5` on 30 test queries, the best score
 * was at most 0.049 for a query with no relevant rule, and at least 0.131 for the others.
 */
const MIN_BEST_SCORE = 0.1;
const MAX_RESULTS = 20;
const CANDIDATES = 50;

interface Candidate {
  id: string;
  text: string;
}

const findCandidates = async ({
  esClient,
  scope,
  idField,
  term,
}: {
  esClient: ElasticsearchClient;
  scope: QueryDslQueryContainer[];
  idField: 'rule_uuid' | 'rule_id';
  term: string;
}): Promise<Candidate[]> => {
  const result = await esClient.search<Pick<RuleSearchRuleDocument, typeof idField | 'text'>>(
    {
      index: RULE_SEARCH_INDEX,
      size: CANDIDATES,
      _source: [idField, 'text'],
      timeout: `${RULE_AI_SEARCH_TIMEOUT_MS}ms`,
      retriever: {
        rrf: {
          rank_window_size: CANDIDATES,
          retrievers: [
            {
              standard: {
                query: { bool: { filter: scope, must: [{ match: { text: term } }] } },
              },
            },
            {
              standard: {
                query: {
                  bool: {
                    filter: scope,
                    must: [{ semantic: { field: 'text.semantic', query: term } }],
                  },
                },
              },
            },
          ],
        },
      },
    },
    { requestTimeout: RULE_AI_SEARCH_TIMEOUT_MS, maxRetries: 0 }
  );
  if (result.timed_out) {
    throw new Error(`The rule search request took more than ${RULE_AI_SEARCH_TIMEOUT_MS} ms`);
  }
  return result.hits.hits.flatMap(({ _source: source }) =>
    source ? [{ id: source[idField], text: source.text }] : []
  );
};

const rerank = async (
  esClient: ElasticsearchClient,
  term: string,
  candidates: Candidate[]
): Promise<string[]> => {
  const response = await esClient.inference.rerank(
    {
      inference_id: RULE_SEARCH_RERANK_MODEL,
      query: term,
      input: candidates.map(({ text }) => text),
      timeout: `${RULE_AI_SEARCH_TIMEOUT_MS}ms`,
    },
    { requestTimeout: RULE_AI_SEARCH_TIMEOUT_MS, maxRetries: 0 }
  );
  const scored = response.rerank.sort((a, b) => b.relevance_score - a.relevance_score);
  if (scored.length === 0 || scored[0].relevance_score < MIN_BEST_SCORE) {
    return [];
  }
  return scored.slice(0, MAX_RESULTS).map(({ index }) => candidates[index].id);
};

export interface SearchRulesWithAiParams {
  esClient: ElasticsearchClient;
  rulesClient: RulesClient;
  spaceId: string;
  term: string;
  filter?: string;
  filterRuleIds?: string[];
  fields?: string[];
  logger: Logger;
}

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
  const fail = (cause: string): never => {
    logger.warn(`AI search of space [${spaceId}] failed: ${cause}`);
    throw new RuleAiSearchError('unavailable', cause);
  };

  if (filterRuleIds?.length === 0) {
    return [];
  }

  let filteredRuleIds: string[] | undefined;
  if (filter || filterRuleIds) {
    const filtered = await findRules({
      rulesClient,
      filter,
      ruleIds: filterRuleIds,
      fields: ['id'],
      page: 1,
      perPage: RULE_AI_SEARCH_MAX_FILTERED_RULES,
      sortField: undefined,
      sortOrder: undefined,
    });
    if (filtered.total > RULE_AI_SEARCH_MAX_FILTERED_RULES) {
      throw new RuleAiSearchError(
        'too_many_filtered_rules',
        `The filter keeps more than ${RULE_AI_SEARCH_MAX_FILTERED_RULES} rules. Make the filter narrower.`
      );
    }
    filteredRuleIds = filtered.data.map(({ id }) => id);
    if (filteredRuleIds.length === 0) {
      return [];
    }
  }

  const candidates = await findCandidates({
    esClient,
    scope: [
      { term: { type: 'rule' } },
      { term: { space_id: spaceId } },
      ...(filteredRuleIds ? [{ terms: { rule_uuid: filteredRuleIds } }] : []),
    ],
    idField: 'rule_uuid',
    term,
  }).catch((error) => fail(`the index request failed: ${error.message}`));
  if (candidates.length === 0) {
    return [];
  }

  // The load comes before the rerank: a document of a deleted rule must not take a place in the
  // result or make a query that matches no rule pass the minimum score.
  const found = await findRules({
    rulesClient,
    filter,
    ruleIds: candidates.map(({ id }) => id),
    fields,
    page: 1,
    perPage: candidates.length,
    sortField: undefined,
    sortOrder: undefined,
  });
  const rulesById = new Map(found.data.map((rule) => [rule.id, rule]));
  const existing = candidates.filter(({ id }) => rulesById.has(id));
  if (existing.length === 0) {
    return [];
  }

  const ruleIds = await rerank(esClient, term, existing).catch((error) =>
    fail(`the reranker failed: ${error.message}`)
  );
  return ruleIds.flatMap((ruleId) => rulesById.get(ruleId) ?? []);
};

export interface SearchPrebuiltRuleAssetsWithAiParams {
  esClient: ElasticsearchClient;
  term: string;
  ruleIds: string[];
  logger: Logger;
}

export const searchPrebuiltRuleAssetsWithAi = async ({
  esClient,
  term,
  ruleIds,
  logger,
}: SearchPrebuiltRuleAssetsWithAiParams): Promise<string[]> => {
  const fail = (cause: string): never => {
    logger.warn(`AI search of the Elastic rules failed: ${cause}`);
    throw new RuleAiSearchError('unavailable', cause);
  };

  if (ruleIds.length === 0) {
    return [];
  }

  const candidates = await findCandidates({
    esClient,
    scope: [{ term: { type: 'prebuilt_asset' } }, { terms: { rule_id: ruleIds } }],
    idField: 'rule_id',
    term,
  }).catch((error) => fail(`the index request failed: ${error.message}`));
  if (candidates.length === 0) {
    return [];
  }
  return rerank(esClient, term, candidates).catch((error) =>
    fail(`the reranker failed: ${error.message}`)
  );
};
