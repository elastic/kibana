/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import {
  RULE_AI_SEARCH_MAX_RESULTS,
  RULE_AI_SEARCH_TIMEOUT_MS,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import { RULE_SEARCH_INDEX } from './rule_search_index';
import type { RuleSearchRuleDocument } from './rule_search_index';

/** The reranker model on the Elastic Inference Service. */
export const RULE_SEARCH_RERANK_MODEL = '.jina-reranker-v3.5';

/**
 * A rule stays when its reranker score is at least `max(min, relative × best score)`. Each
 * reranker has its own score range, so a new reranker needs new values. With
 * `.jina-reranker-v3.5`, the best relevant rule scored 0.34 to 0.58, and the best rule of a query
 * that matches no rule scored -0.15 to 0.14.
 */
const RULE_SEARCH_SCORE_CUT = { min: 0.15, relative: 0.6 } as const;

export interface RankedRule {
  ruleId: string;
  /** The text that the reranker reads. */
  text: string;
}

export interface ScoredRule {
  ruleId: string;
  score: number;
}

/**
 * One request on the index, limited to the space and, with a filter, to the filtered rules.
 * Full-text search on `text` and vector search on `text.semantic`, merged by rank (RRF). Returns
 * the best 50 in order.
 */
export const rankRules = async ({
  esClient,
  spaceId,
  term,
  filteredRuleIds,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  term: string;
  filteredRuleIds?: readonly string[];
}): Promise<RankedRule[]> => {
  const scope: QueryDslQueryContainer[] = [
    { term: { type: 'rule' } },
    { term: { space_id: spaceId } },
    ...(filteredRuleIds ? [{ terms: { rule_id: [...filteredRuleIds] } }] : []),
  ];
  const result = await esClient.search<Pick<RuleSearchRuleDocument, 'rule_id' | 'text'>>(
    {
      index: RULE_SEARCH_INDEX,
      size: RULE_AI_SEARCH_MAX_RESULTS,
      _source: ['rule_id', 'text'],
      timeout: `${RULE_AI_SEARCH_TIMEOUT_MS}ms`,
      retriever: {
        rrf: {
          rank_window_size: RULE_AI_SEARCH_MAX_RESULTS,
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
    source ? [{ ruleId: source.rule_id, text: source.text }] : []
  );
};

/** The reranker scores the rules. Returns them best first. */
export const rerankRules = async ({
  esClient,
  term,
  ranked,
}: {
  esClient: ElasticsearchClient;
  term: string;
  ranked: readonly RankedRule[];
}): Promise<ScoredRule[]> => {
  const response = await esClient.inference.rerank(
    {
      inference_id: RULE_SEARCH_RERANK_MODEL,
      query: term,
      input: ranked.map(({ text }) => text),
      timeout: `${RULE_AI_SEARCH_TIMEOUT_MS}ms`,
    },
    { requestTimeout: RULE_AI_SEARCH_TIMEOUT_MS, maxRetries: 0 }
  );
  return response.rerank
    .map(({ index, relevance_score: score }) => ({ ruleId: ranked[index].ruleId, score }))
    .sort((a, b) => b.score - a.score);
};

/** Keeps the rules with a score of at least `max(min, relative × best score)`. Input best first. */
export const cutByScore = (scored: readonly ScoredRule[]): ScoredRule[] => {
  if (scored.length === 0) {
    return [];
  }
  const threshold = Math.max(
    RULE_SEARCH_SCORE_CUT.min,
    scored[0].score * RULE_SEARCH_SCORE_CUT.relative
  );
  return scored.filter(({ score }) => score >= threshold);
};
