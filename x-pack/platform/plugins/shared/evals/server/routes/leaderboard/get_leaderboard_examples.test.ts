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
import { EVALS_LEADERBOARD_EXAMPLES_URL, API_VERSIONS } from '@kbn/evals-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { createEvaluatorRegistryMock } from '../../evaluators/registry.mock';
import { registerGetLeaderboardExamplesRoute } from './get_leaderboard_examples';

interface SearchRequest {
  query: { bool: { filter: Array<Record<string, unknown>> } };
  aggs: Record<string, unknown>;
}

const observationBucket = (exampleId: string, evaluatorName: string, score: number | null) => ({
  key: {
    suite_id: 'suite-a',
    model_id: 'model-a',
    dataset_id: 'golden',
    evaluator_name: evaluatorName,
    example_id: exampleId,
    execution_id: 'run-1',
  },
  doc_count: 1,
  avg_score: { value: score },
  score_count: { value: score === null ? 0 : 1 },
  latest: { value: 1_000 },
});

describe('GET /internal/evals/leaderboard/examples', () => {
  const setup = (search: (request: SearchRequest) => unknown) => {
    const router = httpServiceMock.createRouter();
    registerGetLeaderboardExamplesRoute({
      router,
      logger: loggingSystemMock.createLogger(),
      canEncrypt: false,
      evaluatorRegistry: createEvaluatorRegistryMock(),
      getInferenceStart: async () => ({ getClient: jest.fn() }) as unknown as InferenceServerStart,
      getEncryptedSavedObjectsStart: async () => encryptedSavedObjectsMock.createStart(),
      getInternalRemoteConfigsSoClient: async () => savedObjectsClientMock.create(),
    });
    const { handler } = (router.versioned as MockedVersionedRouter).getRoute(
      'get',
      EVALS_LEADERBOARD_EXAMPLES_URL
    ).versions[API_VERSIONS.internal.v1];
    const evaluationScoreService = {
      search: jest.fn(async (request: SearchRequest) => search(request)),
    };
    const context = coreMock.createCustomRequestHandlerContext({
      evals: { evaluationScoreService } as any,
    });
    return { handler, context, evaluationScoreService };
  };

  const makeRequest = (query: Record<string, unknown> = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: EVALS_LEADERBOARD_EXAMPLES_URL,
      query: {
        suite_id: 'suite-a',
        model_id: 'model-a',
        from: 'now-30d',
        to: 'now',
        include_local_runs: false,
        ...query,
      },
    });

  it("lists one model's examples with their failed runs and links, scoped to the model", async () => {
    const { handler, context, evaluationScoreService } = setup(({ aggs }) => {
      if (aggs.observations) {
        return {
          aggregations: {
            observations: {
              buckets: [
                observationBucket('ex-ok', 'goal_pass', 0.8),
                observationBucket('ex-failed', 'goal_pass', null),
              ],
            },
          },
        };
      }
      return {
        aggregations: {
          executions: {
            buckets: [{ key: 'run-1', experiment: { buckets: [{ key: 'experiment-1' }] } }],
          },
          datasets: { buckets: [{ key: 'golden', name: { buckets: [{ key: 'Golden set' }] } }] },
        },
      };
    });

    const response = await handler(
      context,
      makeRequest({ dataset_ids: ['golden'] }),
      kibanaResponseFactory
    );

    expect(response.status).toBe(200);
    expect(response.payload.examples).toEqual([
      expect.objectContaining({ exampleId: 'ex-failed', failedRuns: 1, scores: [] }),
      expect.objectContaining({
        exampleId: 'ex-ok',
        datasetName: 'Golden set',
        failedRuns: 0,
        scores: [{ evaluatorName: 'goal_pass', mean: 0.8 }],
        latestExperimentId: 'experiment-1',
      }),
    ]);
    const [leaderboardFilter, ...scope] = evaluationScoreService.search.mock.calls[0][0].query.bool
      .filter as Array<{ bool?: { filter: unknown[] } }>;
    expect(leaderboardFilter.bool?.filter).toContainEqual({
      terms: { 'metadata.suite_id': ['suite-a'] },
    });
    expect(leaderboardFilter.bool?.filter).toContainEqual({
      terms: { 'example.dataset.id': ['golden'] },
    });
    expect(scope).toEqual([{ term: { 'task.model.id': 'model-a' } }]);
    for (const [request] of evaluationScoreService.search.mock.calls) {
      expect(request).toMatchObject({ allow_partial_search_results: false });
    }
  });

  it('uses only the latest runs when the leaderboard does', async () => {
    const older = observationBucket('ex-1', 'goal_pass', 0.1);
    const newer = observationBucket('ex-1', 'goal_pass', 0.9);
    const { handler, context } = setup(({ aggs }) => ({
      aggregations: aggs.observations
        ? {
            observations: {
              buckets: [
                older,
                {
                  ...newer,
                  key: { ...newer.key, execution_id: 'run-2' },
                  latest: { value: 2_000 },
                },
              ],
            },
          }
        : {},
    }));

    const response = await handler(
      context,
      makeRequest({ latest_runs_per_example: 1 }),
      kibanaResponseFactory
    );

    expect(response.payload.examples).toEqual([
      expect.objectContaining({ runs: 1, scores: [{ evaluatorName: 'goal_pass', mean: 0.9 }] }),
    ]);
  });

  it('rejects too many pipelines', async () => {
    const { handler, context } = setup(() => ({}));
    const response = await handler(
      context,
      makeRequest({ pipelines: Array.from({ length: 21 }, (_, index) => `p-${index}`) }),
      kibanaResponseFactory
    );
    expect(response.status).toBe(400);
  });
});
