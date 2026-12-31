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
import { API_VERSIONS, EVALS_SCORES_REFRESH_URL } from '@kbn/evals-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { createEvaluatorRegistryMock } from '../../evaluators/registry.mock';
import { EVALS_API_PRIVILEGES } from '../../../common';
import { registerRefreshScoresRoute } from './refresh_scores';

describe('POST /internal/evals/scores/_refresh', () => {
  const setup = () => {
    const router = httpServiceMock.createRouter();
    const logger = loggingSystemMock.createLogger();
    registerRefreshScoresRoute({
      router,
      logger,
      canEncrypt: false,
      evaluatorRegistry: createEvaluatorRegistryMock(),
      getInferenceStart: async () => ({ getClient: jest.fn() }) as unknown as InferenceServerStart,
      getEncryptedSavedObjectsStart: async () => encryptedSavedObjectsMock.createStart(),
      getInternalRemoteConfigsSoClient: async () => savedObjectsClientMock.create(),
    });

    const versionedRouter = router.versioned as MockedVersionedRouter;
    const route = versionedRouter.getRoute('post', EVALS_SCORES_REFRESH_URL);
    const { handler } = route.versions[API_VERSIONS.internal.v1];

    const evaluationScoreService = { refresh: jest.fn().mockResolvedValue(undefined) };
    const context = coreMock.createCustomRequestHandlerContext({
      evals: { evaluationScoreService } as any,
    });
    const request = httpServerMock.createKibanaRequest({
      method: 'post',
      path: EVALS_SCORES_REFRESH_URL,
    });

    return { handler, context, request, evaluationScoreService, route, logger };
  };

  it('requires the manage evals privilege', () => {
    const { route } = setup();

    expect(route.config.security).toEqual({
      authz: { requiredPrivileges: [EVALS_API_PRIVILEGES.manage] },
    });
  });

  it('refreshes the scores and returns 200', async () => {
    const { handler, context, request, evaluationScoreService } = setup();

    const response = await handler(context as any, request, kibanaResponseFactory);

    expect(evaluationScoreService.refresh).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
  });

  it('returns 500 with the error message when the refresh fails', async () => {
    const { handler, context, request, evaluationScoreService, logger } = setup();
    evaluationScoreService.refresh.mockRejectedValueOnce(new Error('cluster unavailable'));

    const response = await handler(context as any, request, kibanaResponseFactory);

    expect(response.status).toBe(500);
    expect(response.payload).toEqual({ message: 'cluster unavailable' });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
  });
});
