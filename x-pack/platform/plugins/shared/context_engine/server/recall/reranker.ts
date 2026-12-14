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
  rerank(params: {
    query: string;
    candidates: readonly RecallResult[];
    inferenceId?: string;
  }): Promise<RecallResult[]>;
}

const PREFERRED_ELASTIC_IDS = [
  '.jina-reranker-v3.5',
  '.jina-reranker-v3',
  '.jina-reranker-v2-base-multilingual',
] as const;

const selectEndpointId = (
  endpoints: readonly InferenceInferenceEndpointInfo[]
): string | undefined =>
  PREFERRED_ELASTIC_IDS.find((id) =>
    endpoints.some(
      ({ service, inference_id: candidate }) => service === 'elastic' && candidate === id
    )
  );

/** Reranks candidates against a query with `inferenceId`, else the highest-priority supported EIS rerank endpoint. */
export const createRecallReranker = (esClient: ElasticsearchClient): RecallReranker => ({
  rerank: async ({ query, candidates, inferenceId: configuredInferenceId }) => {
    if (candidates.length <= 1) {
      return [...candidates];
    }
    const inferenceId =
      configuredInferenceId ??
      selectEndpointId(
        (await esClient.inference.get({ inference_id: '_all', task_type: 'rerank' })).endpoints
      );
    if (!inferenceId) {
      throw new Error(
        'Recall needs a supported EIS rerank inference endpoint, and Elasticsearch has none'
      );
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
