/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { RULE_AI_SEARCH_MAX_RESULTS } from '../../../../../../../common/detection_engine/rule_management/ai_search';
import { RULE_SEARCH_INDEX } from './rule_search_index';
import type { RuleSearchRuleDocument, RuleSearchScoreCut } from './rule_search_index';

/** An index request or a reranker call that takes longer fails, and the search falls back. */
export const RULE_SEARCH_TIMEOUT_MS = 5_000;

export interface RankedRule {
  ruleId: string;
  /** The text the reranker reads. */
  text: string;
}

export interface ScoredRule {
  ruleId: string;
  score: number;
}

/**
 * Step 2: one request on the index, limited to the space and, when set, to the candidate rules.
 * Words (BM25 on the name and the text, with prefix match) and meaning (`semantic_text`), merged
 * with RRF. Returns the best 50 in order.
 */
export const rankRules = async ({
  esClient,
  spaceId,
  term,
  candidateIds,
}: {
  esClient: ElasticsearchClient;
  spaceId: string;
  term: string;
  candidateIds?: readonly string[];
}): Promise<RankedRule[]> => {
  const scope: QueryDslQueryContainer[] = [
    { term: { type: 'rule' } },
    { term: { space_id: spaceId } },
    ...(candidateIds ? [{ terms: { rule_id: [...candidateIds] } }] : []),
  ];
  const result = await esClient.search<Pick<RuleSearchRuleDocument, 'rule_id' | 'text_words'>>(
    {
      index: RULE_SEARCH_INDEX,
      size: RULE_AI_SEARCH_MAX_RESULTS,
      _source: ['rule_id', 'text_words'],
      retriever: {
        rrf: {
          rank_window_size: RULE_AI_SEARCH_MAX_RESULTS,
          retrievers: [
            {
              standard: {
                query: {
                  bool: {
                    filter: scope,
                    must: [
                      {
                        multi_match: {
                          query: term,
                          type: 'bool_prefix',
                          fields: ['name^3', 'text_words'],
                        },
                      },
                    ],
                  },
                },
              },
            },
            {
              standard: {
                query: {
                  bool: { filter: scope, must: [{ semantic: { field: 'text', query: term } }] },
                },
              },
            },
          ],
        },
      },
    },
    { requestTimeout: RULE_SEARCH_TIMEOUT_MS }
  );
  return result.hits.hits.flatMap(({ _source: source }) =>
    source ? [{ ruleId: source.rule_id, text: source.text_words }] : []
  );
};

/** Step 3: the reranker scores the ranked rules. Returns them best first. */
export const rerankRules = async ({
  esClient,
  rerankId,
  term,
  ranked,
}: {
  esClient: ElasticsearchClient;
  rerankId: string;
  term: string;
  ranked: readonly RankedRule[];
}): Promise<ScoredRule[]> => {
  if (ranked.length === 0) {
    return [];
  }
  const response = await esClient.inference.rerank(
    {
      inference_id: rerankId,
      query: term,
      input: ranked.map(({ text }) => text),
      timeout: `${RULE_SEARCH_TIMEOUT_MS}ms`,
    },
    { requestTimeout: RULE_SEARCH_TIMEOUT_MS }
  );
  return response.rerank
    .map(({ index, relevance_score: score }) => ({ ruleId: ranked[index].ruleId, score }))
    .sort((a, b) => b.score - a.score);
};

const sigmoid = (value: number): number => 1 / (1 + Math.exp(-value));

/**
 * Keeps the rules with a score of at least `max(min, relative × best score)`, for example
 * `max(1.0, 0.6 × best score)` with the EIS reranker. The input is best first.
 */
export const cutByScore = (
  scored: readonly ScoredRule[],
  { min, relative, sigmoid: useSigmoid }: RuleSearchScoreCut
): ScoredRule[] => {
  if (scored.length === 0) {
    return [];
  }
  const normalize = useSigmoid ? sigmoid : (score: number) => score;
  const threshold = Math.max(min, normalize(scored[0].score) * relative);
  return scored.filter(({ score }) => normalize(score) >= threshold);
};
