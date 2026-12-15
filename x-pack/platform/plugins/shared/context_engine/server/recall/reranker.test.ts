/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type {
  InferenceGetResponse,
  InferenceInferenceEndpointInfo,
  InferenceRankedDocument,
  InferenceRerankResponse,
} from '@elastic/elasticsearch/lib/api/types';
import type { RecallResult } from '@kbn/context-engine-common';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  createRecallReranker,
  RecallRerankEndpointNotFoundError,
  type RecallReranker,
} from './reranker';

const QUERY = 'deployment checklist';
const CANDIDATES: RecallResult[] = [
  { id: 'ki-0', source: 'ai_index:ops', content: 'Deployments need a ticket' },
  { id: 'ki-1', source: 'ai_index:ops', content: 'Run the checklist' },
  { id: 'ki-2', source: 'ai_index:docs', content: 'Rollbacks need approval' },
];

const endpoint = (service: string, inferenceId: string): InferenceInferenceEndpointInfo => ({
  inference_id: inferenceId,
  task_type: 'rerank',
  service,
  service_settings: {},
});

const endpoints = (...list: InferenceInferenceEndpointInfo[]): InferenceGetResponse => ({
  endpoints: list,
});

const ranked = (...rerank: InferenceRankedDocument[]): InferenceRerankResponse => ({ rerank });

const esResponseError = (statusCode: number) =>
  new errors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: { error: { type: 'status_exception', reason: `status ${statusCode}` } },
    })
  );

const PRIORITY_ORDER = [
  endpoint('elastic', '.jina-reranker-v3.5'),
  endpoint('elastic', '.jina-reranker-v3'),
  endpoint('elastic', '.jina-reranker-v2-base-multilingual'),
];

const UNSUPPORTED = [
  endpoint('elastic', '.jina-reranker-m0'),
  endpoint('elastic', '.custom-eis-reranker'),
  endpoint('elasticsearch', 'local-reranker'),
  endpoint('cohere', 'cohere-reranker'),
];

describe('createRecallReranker', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let reranker: RecallReranker;

  const rerank = (candidates: readonly RecallResult[] = CANDIDATES) =>
    reranker.rerank({ query: QUERY, candidates });

  const rerankedIds = async (candidates?: readonly RecallResult[]) =>
    (await rerank(candidates)).map(({ id }) => id);

  const rerankedWith = () =>
    esClient.inference.rerank.mock.calls.map(([request]) => request.inference_id);

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.inference.get.mockResolvedValue(endpoints(endpoint('elastic', '.jina-reranker-v3')));
    esClient.inference.rerank.mockResolvedValue(ranked({ index: 0, relevance_score: 0.9 }));
    reranker = createRecallReranker(esClient);
  });

  describe('endpoint selection', () => {
    it('reranks with the given inference ID without listing endpoints', async () => {
      await reranker.rerank({ query: QUERY, candidates: CANDIDATES, inferenceId: 'my-reranker' });

      expect(esClient.inference.get).not.toHaveBeenCalled();
      expect(rerankedWith()).toEqual(['my-reranker']);
    });

    it('lists only rerank endpoints', async () => {
      await rerank();

      expect(esClient.inference.get).toHaveBeenCalledWith({
        inference_id: '_all',
        task_type: 'rerank',
      });
    });

    it.each(
      PRIORITY_ORDER.map((preferred, position) => [
        preferred.inference_id,
        [...UNSUPPORTED, ...PRIORITY_ORDER.slice(position)].reverse(),
      ])
    )('picks %s over every lower-priority endpoint', async (expected, available) => {
      esClient.inference.get.mockResolvedValue(endpoints(...available));

      await rerank();

      expect(rerankedWith()).toEqual([expected]);
    });

    it.each<[string, InferenceInferenceEndpointInfo[]]>([
      ['no endpoints', []],
      ['only the m0 EIS reranker', [endpoint('elastic', '.jina-reranker-m0')]],
      ['only another EIS reranker', [endpoint('elastic', '.custom-eis-reranker')]],
      ['only a local Elasticsearch reranker', [endpoint('elasticsearch', 'local-reranker')]],
      ['only a third-party reranker', [endpoint('cohere', 'cohere-reranker')]],
      ['a supported ID on a non-elastic service', [endpoint('cohere', '.jina-reranker-v3')]],
      ['only unsupported endpoints', UNSUPPORTED],
    ])('throws without reranking when Elasticsearch has %s', async (_name, available) => {
      esClient.inference.get.mockResolvedValue(endpoints(...available));

      await expect(rerank()).rejects.toThrow(/supported EIS rerank inference endpoint/);
      expect(esClient.inference.rerank).not.toHaveBeenCalled();
    });

    it('discovers endpoints fresh on every call', async () => {
      esClient.inference.get
        .mockResolvedValueOnce(endpoints(endpoint('elastic', '.jina-reranker-v3')))
        .mockResolvedValueOnce(
          endpoints(
            endpoint('elastic', '.jina-reranker-v3'),
            endpoint('elastic', '.jina-reranker-v3.5')
          )
        );

      await rerank();
      await rerank();

      expect(esClient.inference.get).toHaveBeenCalledTimes(2);
      expect(rerankedWith()).toEqual(['.jina-reranker-v3', '.jina-reranker-v3.5']);
    });
  });

  describe('errors', () => {
    it.each([
      ['an Elasticsearch 404', esResponseError(404)],
      ['an Elasticsearch 429', esResponseError(429)],
      ['an Elasticsearch 503', esResponseError(503)],
      ['a generic error', new Error('socket hang up')],
    ])('propagates %s from reranking without retrying', async (_name, failure) => {
      esClient.inference.rerank.mockRejectedValueOnce(failure);

      await expect(rerank()).rejects.toBe(failure);
      expect(esClient.inference.get).toHaveBeenCalledTimes(1);
      expect(esClient.inference.rerank).toHaveBeenCalledTimes(1);
    });

    it('throws RecallRerankEndpointNotFoundError when the given inference ID does not exist', async () => {
      esClient.inference.rerank.mockRejectedValueOnce(esResponseError(404));

      await expect(
        reranker.rerank({ query: QUERY, candidates: CANDIDATES, inferenceId: 'my-reranker' })
      ).rejects.toThrow(new RecallRerankEndpointNotFoundError('my-reranker'));
    });

    it('propagates a discovery error without reranking', async () => {
      const failure = esResponseError(503);
      esClient.inference.get.mockRejectedValueOnce(failure);

      await expect(rerank()).rejects.toBe(failure);
      expect(esClient.inference.get).toHaveBeenCalledTimes(1);
      expect(esClient.inference.rerank).not.toHaveBeenCalled();
    });
  });

  describe('ranking', () => {
    it('reranks the candidate contents without returning them and orders by descending score', async () => {
      esClient.inference.rerank.mockResolvedValue(
        ranked(
          { index: 0, relevance_score: 0.1 },
          { index: 1, relevance_score: 0.9 },
          { index: 2, relevance_score: 0.5 }
        )
      );

      await expect(rerank()).resolves.toEqual([CANDIDATES[1], CANDIDATES[2], CANDIDATES[0]]);
      expect(esClient.inference.rerank).toHaveBeenCalledWith({
        inference_id: '.jina-reranker-v3',
        query: QUERY,
        input: ['Deployments need a ticket', 'Run the checklist', 'Rollbacks need approval'],
        return_documents: false,
      });
    });

    it('breaks score ties by ascending index', async () => {
      esClient.inference.rerank.mockResolvedValue(
        ranked(
          { index: 2, relevance_score: 0.5 },
          { index: 1, relevance_score: 0.9 },
          { index: 0, relevance_score: 0.5 }
        )
      );

      await expect(rerankedIds()).resolves.toEqual(['ki-1', 'ki-0', 'ki-2']);
    });

    it('drops out-of-bounds indices and keeps valid ones in descending score order', async () => {
      esClient.inference.rerank.mockResolvedValue(
        ranked(
          { index: 3, relevance_score: 1 },
          { index: -1, relevance_score: 1 },
          { index: 1, relevance_score: 0.5 },
          { index: 2, relevance_score: 0.8 }
        )
      );

      await expect(rerankedIds()).resolves.toEqual(['ki-2', 'ki-1']);
    });

    it.each<[string, RecallResult[]]>([
      ['no candidates', []],
      ['a single candidate', [CANDIDATES[0]]],
    ])('returns %s as is without calling Elasticsearch', async (_name, candidates) => {
      await expect(rerank(candidates)).resolves.toEqual(candidates);
      expect(esClient.inference.get).not.toHaveBeenCalled();
      expect(esClient.inference.rerank).not.toHaveBeenCalled();
    });

    it.each([
      ['an empty ranking', ranked()],
      ['only out-of-bounds indices', ranked({ index: 7, relevance_score: 0.4 })],
    ])('throws when the endpoint returns %s', async (_name, response) => {
      esClient.inference.rerank.mockResolvedValue(response);

      await expect(rerank()).rejects.toThrow(/no ranked documents/);
    });
  });
});
