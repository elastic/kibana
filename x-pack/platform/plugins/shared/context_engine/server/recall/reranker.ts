/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceInferenceEndpointInfo } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { RecallResult } from '@kbn/context-engine-common';

export interface RecallReranker {
  rerank(params: { query: string; candidates: readonly RecallResult[] }): Promise<RecallResult[]>;
}

const PREFERRED_ELASTIC_IDS = [
  '.jina-reranker-v3.5',
  '.jina-reranker-v3',
  '.jina-reranker-v2-base-multilingual',
] as const;

const selectEndpointId = (
  endpoints: readonly InferenceInferenceEndpointInfo[]
): string | undefined => {
  const elastic = endpoints.filter(({ service }) => service === 'elastic');
  const preferred = PREFERRED_ELASTIC_IDS.find((id) =>
    elastic.some(({ inference_id: candidate }) => candidate === id)
  );
  const selected =
    elastic.find(({ inference_id: id }) => id !== '.jina-reranker-m0') ??
    elastic[0] ??
    endpoints.find(({ service }) => service === 'elasticsearch') ??
    endpoints[0];
  return preferred ?? selected?.inference_id;
};

/** Reranks candidates against a query with the best rerank inference endpoint Elasticsearch has. */
export const createRecallReranker = (esClient: ElasticsearchClient): RecallReranker => ({
  rerank: async ({ query, candidates }) => {
    if (candidates.length <= 1) {
      return [...candidates];
    }
    const { endpoints } = await esClient.inference.get({
      inference_id: '_all',
      task_type: 'rerank',
    });
    const inferenceId = selectEndpointId(endpoints);
    if (!inferenceId) {
      throw new Error('Recall needs a rerank inference endpoint, and Elasticsearch has none');
    }
    const response = await esClient.inference.rerank({
      inference_id: inferenceId,
      query,
      input: candidates.map(({ content }) => content),
      return_documents: false,
    });
    const ranked = [...response.rerank]
      .sort((a, b) => b.relevance_score - a.relevance_score || a.index - b.index)
      .map(({ index }) => candidates[index])
      .filter((candidate) => candidate !== undefined);
    if (ranked.length === 0) {
      throw new Error('The rerank inference endpoint returned no ranked documents');
    }
    return ranked;
  },
});
