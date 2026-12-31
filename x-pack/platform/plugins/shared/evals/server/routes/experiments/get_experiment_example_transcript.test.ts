/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server/mocks';
import type { MockedVersionedRouter } from '@kbn/core-http-router-server-internal/mocks';
import {
  API_VERSIONS,
  EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL,
  buildSpaceFilter,
} from '@kbn/evals-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { EVALS_API_PRIVILEGES } from '../../../common';
import { createEvaluatorRegistryMock } from '../../evaluators/registry.mock';
import { registerGetExperimentExampleTranscriptRoute } from './get_experiment_example_transcript';

const transcript = {
  conversations: [
    {
      id: 'default',
      turns: [
        {
          id: 't1',
          index: 0,
          conversation_id: 'default',
          message: 'hi',
          reply: 'hello',
          trace_ids: [],
          status: 'completed',
        },
      ],
    },
  ],
};

describe('GET experiment example transcript', () => {
  const setup = () => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    const getSpaceId = jest.fn().mockResolvedValue('space-a');
    registerGetExperimentExampleTranscriptRoute({
      router,
      logger,
      canEncrypt: false,
      evaluatorRegistry: createEvaluatorRegistryMock(),
      getInferenceStart: async () => ({ getClient: jest.fn() }) as unknown as InferenceServerStart,
      getEncryptedSavedObjectsStart: async () => encryptedSavedObjectsMock.createStart(),
      getInternalRemoteConfigsSoClient: async () => savedObjectsClientMock.create(),
      getSpaceId,
    });

    const versionedRouter = router.versioned as MockedVersionedRouter;
    const route = versionedRouter.getRoute('get', EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL);
    const routeConfig = versionedRouter.get.mock.calls[0][0];
    const { handler } = route.versions[API_VERSIONS.internal.v1];
    const transcriptService = { search: jest.fn().mockResolvedValue({ hits: { hits: [] } }) };
    const turnScoreService = { search: jest.fn().mockResolvedValue({ hits: { hits: [] } }) };
    const context = coreMock.createCustomRequestHandlerContext({
      evals: { transcriptService, turnScoreService } as any,
    });

    return { routeConfig, handler, context, transcriptService, turnScoreService, logger };
  };

  const makeRequest = (query: { execution_id?: string } = {}) =>
    httpServerMock.createKibanaRequest({
      method: 'get',
      path: EVALS_EXPERIMENT_EXAMPLE_TRANSCRIPT_URL,
      params: {
        experimentId: 'experiment-123',
        datasetId: 'dataset-123',
        exampleId: 'example-123',
        repetitionIndex: 1,
      },
      query,
    });

  it('requires the evals read privilege', () => {
    const { routeConfig } = setup();
    expect(routeConfig.security).toEqual({
      authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.read] },
    });
  });

  it('reads the transcript and turn scores of one repetition in the active space', async () => {
    const { handler, context, transcriptService, turnScoreService } = setup();
    transcriptService.search.mockResolvedValueOnce({
      hits: { hits: [{ _source: { experiment_id: 'experiment-a', transcript } }] },
    });
    turnScoreService.search.mockResolvedValueOnce({
      hits: {
        hits: [
          {
            _source: {
              conversation: { key: 'default' },
              turn: { id: 't1', index: 0 },
              evaluator: { name: 'groundedness (per turn)', score: 0.5, explanation: 'ok' },
            },
          },
          { _source: { evaluator: { name: 'malformed' } } },
        ],
      },
    });

    const response = await handler(
      context,
      makeRequest({ execution_id: 'exec-1' }),
      kibanaResponseFactory
    );

    const expectedQuery = {
      bool: {
        must: [
          { term: { 'example.dataset.id': 'dataset-123' } },
          { term: { 'metadata.execution_id': 'exec-1' } },
          buildSpaceFilter('space-a'),
          { term: { 'example.id': 'example-123' } },
          { term: { 'task.repetition_index': 1 } },
        ],
      },
    };
    expect(transcriptService.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: expectedQuery, size: 1 })
    );
    // Only the turn scores of the experiment the transcript came from.
    expect(turnScoreService.search).toHaveBeenCalledWith(
      expect.objectContaining({
        query: {
          bool: {
            must: [...expectedQuery.bool.must, { term: { experiment_id: 'experiment-a' } }],
          },
        },
      })
    );
    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      transcript,
      turn_scores: [
        {
          conversation_key: 'default',
          turn_id: 't1',
          turn_index: 0,
          evaluator: { name: 'groundedness (per turn)', score: 0.5, explanation: 'ok' },
        },
      ],
      turn_scores_truncated: false,
    });
  });

  it('says when an example repetition has more turn scores than it returns', async () => {
    const { handler, context, turnScoreService } = setup();
    turnScoreService.search.mockResolvedValueOnce({
      hits: { total: { value: 10_001, relation: 'gte' }, hits: [] },
    });

    const response = await handler(context, makeRequest(), kibanaResponseFactory);

    expect(turnScoreService.search).toHaveBeenCalledWith(
      expect.objectContaining({ size: 10_000, track_total_hits: 10_001 })
    );
    expect(response.payload).toMatchObject({ turn_scores_truncated: true });
  });

  it('omits the transcript for examples that have none', async () => {
    const { handler, context } = setup();

    const response = await handler(context, makeRequest(), kibanaResponseFactory);

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ turn_scores: [], turn_scores_truncated: false });
  });

  it('returns 500 when the read fails', async () => {
    const { handler, context, transcriptService, logger } = setup();
    transcriptService.search.mockRejectedValueOnce(new Error('boom'));

    const response = await handler(context, makeRequest(), kibanaResponseFactory);

    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalled();
  });
});
