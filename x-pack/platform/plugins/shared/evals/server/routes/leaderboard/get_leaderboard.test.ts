/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { MockedVersionedRouter } from '@kbn/core-http-router-server-mocks';
import { EVALS_LEADERBOARD_URL, API_VERSIONS } from '@kbn/evals-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { createEvaluatorRegistryMock } from '../../evaluators/registry.mock';
import { registerGetLeaderboardRoute } from './get_leaderboard';

interface SearchRequest {
  query: { bool: { filter: Array<Record<string, unknown>> } };
  aggs: Record<string, { composite?: { after?: Record<string, unknown> } }>;
}

const observationBucket = (
  modelId: string,
  exampleId: string,
  executionId: string,
  score: number
) => ({
  key: {
    suite_id: 'suite-a',
    model_id: modelId,
    dataset_id: 'ds-1',
    evaluator_name: 'correctness',
    example_id: exampleId,
    execution_id: executionId,
  },
  doc_count: 1,
  avg_score: { value: score },
  score_count: { value: 1 },
  latest: { value: 1_000 },
});

describe('GET /internal/evals/leaderboard', () => {
  const setup = (search: (request: SearchRequest) => unknown) => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerGetLeaderboardRoute({
      router,
      logger,
      canEncrypt: false,
      evaluatorRegistry: createEvaluatorRegistryMock(),
      getInferenceStart: async () => ({ getClient: jest.fn() }) as unknown as InferenceServerStart,
      getEncryptedSavedObjectsStart: async () => encryptedSavedObjectsMock.createStart(),
      getInternalRemoteConfigsSoClient: async () => savedObjectsClientMock.create(),
    });
    const versionedRouter = router.versioned as MockedVersionedRouter;
    const { handler } = versionedRouter.getRoute('get', EVALS_LEADERBOARD_URL).versions[
      API_VERSIONS.internal.v1
    ];
    const evaluationScoreService = {
      search: jest.fn(async (request: SearchRequest) => search(request)),
    };
    const context = coreMock.createCustomRequestHandlerContext({
      evals: { evaluationScoreService } as any,
    });
    return { handler, context, evaluationScoreService, logger };
  };

  const makeRequest = (query: Record<string, unknown> = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: EVALS_LEADERBOARD_URL,
      query: {
        suite_ids: ['suite-a'],
        from: 'now-30d',
        to: 'now',
        include_local_runs: false,
        latest_runs_per_example: 3,
        min_coverage: 0.8,
        ...query,
      },
    });

  it('pages through the per-run buckets and ranks the models', async () => {
    const { handler, context, evaluationScoreService } = setup(({ aggs }) => {
      if (aggs.observations) {
        const pages = [
          { buckets: [observationBucket('a', 'ex-1', 'run-a', 0.9)], after_key: { page: 1 } },
          { buckets: [observationBucket('b', 'ex-1', 'run-b', 0.4)], after_key: { page: 2 } },
          { buckets: [] },
        ];
        const page = Number(aggs.observations.composite?.after?.page ?? 0);
        return { aggregations: { observations: pages[page] } };
      }
      if (aggs.slices) {
        return { aggregations: { slices: { buckets: [] } } };
      }
      return {
        aggregations: {
          suites: { buckets: [{ key: 'suite-a' }, { key: 'suite-b' }] },
          pipelines: { buckets: [{ key: 'kibana-evals-daily-llm-evals' }] },
        },
      };
    });

    const response = await handler(context, makeRequest({ branch: 'main' }), kibanaResponseFactory);

    expect(response.status).toBe(200);
    expect(
      response.payload.models.map(({ modelId, rank }: { modelId: string; rank: number }) => [
        modelId,
        rank,
      ])
    ).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect(response.payload.availableSuites).toEqual(['suite-a', 'suite-b']);
    expect(response.payload.availablePipelines).toEqual(['kibana-evals-daily-llm-evals']);
    expect(response.payload.truncated).toBe(false);

    const observationCalls = evaluationScoreService.search.mock.calls.filter(
      ([request]) => request.aggs.observations
    );
    // Two pages with buckets, then an empty page ends the loop.
    expect(observationCalls).toHaveLength(3);
    expect(observationCalls[0][0].query.bool.filter).toEqual(
      expect.arrayContaining([
        { terms: { 'metadata.suite_id': ['suite-a'] } },
        { term: { 'metadata.git.branch': 'main' } },
        { exists: { field: 'metadata.ci.build_id' } },
      ])
    );
  });

  it('keeps the selected pipelines, plus local runs when asked', async () => {
    const { handler, context, evaluationScoreService } = setup(({ aggs }) => ({
      aggregations: aggs.observations
        ? { observations: { buckets: [] } }
        : { slices: { buckets: [] }, suites: { buckets: [] }, pipelines: { buckets: [] } },
    }));

    await handler(
      context,
      makeRequest({ pipelines: ['kibana-evals-weekly-llm-evals'], include_local_runs: true }),
      kibanaResponseFactory
    );

    const [[observationRequest]] = evaluationScoreService.search.mock.calls.filter(
      ([request]) => request.aggs.observations
    );
    expect(observationRequest.query.bool.filter).toContainEqual({
      bool: {
        should: [
          { terms: { 'metadata.ci.pipeline_slug': ['kibana-evals-weekly-llm-evals'] } },
          { bool: { must_not: { exists: { field: 'metadata.ci.build_id' } } } },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('reads only the selected datasets but lists every dataset for the picker', async () => {
    const sliceBucket = (datasetId: string) => ({
      key: { suite_id: 'suite-a', dataset_id: datasetId, evaluator_name: 'correctness' },
      dataset_name: { buckets: [{ key: `Name of ${datasetId}` }] },
    });
    const { handler, context, evaluationScoreService } = setup(({ aggs }) => {
      if (aggs.observations) {
        return {
          aggregations: {
            observations: {
              buckets: [
                observationBucket('a', 'ex-1', 'run-a', 0.9),
                observationBucket('b', 'ex-1', 'run-b', 0.1),
              ],
            },
          },
        };
      }
      return {
        aggregations: {
          slices: { buckets: [sliceBucket('ds-1'), sliceBucket('ds-2')] },
          suites: { buckets: [] },
        },
      };
    });

    const response = await handler(
      context,
      makeRequest({ dataset_ids: ['ds-1'] }),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    const filtersOf = (aggregation: string) =>
      evaluationScoreService.search.mock.calls
        .filter(([request]) => request.aggs[aggregation])
        .map(([request]) => request.query.bool.filter);
    const datasetFilter = { terms: { 'example.dataset.id': ['ds-1'] } };
    // Filtered in the search, so other datasets cannot use up the bucket limit.
    expect(filtersOf('observations')).toEqual([expect.arrayContaining([datasetFilter])]);
    expect(filtersOf('slices')).toEqual([expect.not.arrayContaining([datasetFilter])]);
    expect(response.payload.availableDatasets).toEqual([
      { suiteId: 'suite-a', datasetId: 'ds-1', datasetName: 'Name of ds-1' },
      { suiteId: 'suite-a', datasetId: 'ds-2', datasetName: 'Name of ds-2' },
    ]);
  });

  it('asks Elasticsearch to fail rather than return partial results', async () => {
    const { handler, context, evaluationScoreService } = setup(() => ({ aggregations: {} }));

    await handler(context, makeRequest(), kibanaResponseFactory);

    expect(evaluationScoreService.search).toHaveBeenCalledTimes(3);
    for (const [request] of evaluationScoreService.search.mock.calls) {
      expect(request).toMatchObject({ allow_partial_search_results: false });
    }
  });

  it('returns 500 when the search fails', async () => {
    const { handler, context, logger } = setup(() => {
      throw new Error('boom');
    });

    const response = await handler(context, makeRequest(), kibanaResponseFactory);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });
});
