/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock, httpServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { ResourceTypes } from '@kbn/product-doc-common';
import { registerInstallationRoutes } from './installation';
import { INSTALL_ALL_API_PATH } from '../../common/http_api/installation';
import type { InternalServices } from '../types';
import type { DocumentationManager } from '../services/doc_manager';

const esUnauthorizedError = () =>
  new errors.ResponseError({
    statusCode: 401,
    body: { error: { type: 'status_exception', reason: 'Invalid API key' } },
    headers: {},
    warnings: [],
    meta: {} as any,
  });

describe('installation routes', () => {
  let documentationManager: jest.Mocked<
    Pick<
      DocumentationManager,
      | 'installSecurityLabs'
      | 'getSecurityLabsStatus'
      | 'installOpenApiSpec'
      | 'getOpenApiSpecStatus'
    >
  >;
  let installHandler: (
    ctx: unknown,
    req: ReturnType<typeof httpServerMock.createKibanaRequest>,
    res: typeof kibanaResponseFactory
  ) => Promise<{ status: number; payload: unknown }>;

  beforeEach(() => {
    documentationManager = {
      installSecurityLabs: jest.fn(),
      getSecurityLabsStatus: jest.fn(),
      installOpenApiSpec: jest.fn(),
      getOpenApiSpecStatus: jest.fn(),
    };
    const router = httpServiceMock.createRouter();
    registerInstallationRoutes({
      router,
      getServices: () =>
        ({
          logger: loggingSystemMock.createLogger(),
          documentationManager,
        }) as unknown as InternalServices,
    });
    const route = router.post.mock.calls.find(([config]) => config.path === INSTALL_ALL_API_PATH);
    installHandler = route![1] as unknown as typeof installHandler;
  });

  const callInstall = (resourceType: string) =>
    installHandler(
      {},
      httpServerMock.createKibanaRequest({
        body: { inferenceId: '.jina-embeddings-v5-text-small', resourceType },
      }),
      kibanaResponseFactory
    );

  describe(`POST ${INSTALL_ALL_API_PATH} for ${ResourceTypes.securityLabs}`, () => {
    it('returns installed: true on success', async () => {
      documentationManager.getSecurityLabsStatus.mockResolvedValue({ status: 'installed' });

      const response = await callInstall(ResourceTypes.securityLabs);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({ installed: true });
    });

    it('returns installed: false with the failure reason when the installer throws', async () => {
      documentationManager.installSecurityLabs.mockRejectedValue(esUnauthorizedError());
      documentationManager.getSecurityLabsStatus.mockResolvedValue({
        status: 'error',
        failureReason: 'Invalid API key',
      });

      const response = await callInstall(ResourceTypes.securityLabs);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({ installed: false, failureReason: 'Invalid API key' });
    });

    it('returns installed: false when the installer throws and existing content was kept', async () => {
      documentationManager.installSecurityLabs.mockRejectedValue(esUnauthorizedError());
      documentationManager.getSecurityLabsStatus.mockResolvedValue({ status: 'installed' });

      const response = await callInstall(ResourceTypes.securityLabs);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({ installed: false, failureReason: expect.any(String) });
    });

    it('falls back to the thrown message when no failure reason was recorded', async () => {
      documentationManager.installSecurityLabs.mockRejectedValue(
        new Error('Security Labs content requires an enterprise license')
      );
      documentationManager.getSecurityLabsStatus.mockResolvedValue({ status: 'uninstalled' });

      const response = await callInstall(ResourceTypes.securityLabs);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({
        installed: false,
        failureReason: 'Security Labs content requires an enterprise license',
      });
    });
  });

  describe(`POST ${INSTALL_ALL_API_PATH} for ${ResourceTypes.openapiSpec}`, () => {
    it('returns installed: false with the failure reason when the installer throws', async () => {
      documentationManager.installOpenApiSpec.mockRejectedValue(esUnauthorizedError());
      documentationManager.getOpenApiSpecStatus.mockResolvedValue({
        status: 'error',
        failureReason: 'Invalid API key',
      });

      const response = await callInstall(ResourceTypes.openapiSpec);

      expect(response.status).toBe(200);
      expect(response.payload).toEqual({ installed: false, failureReason: 'Invalid API key' });
    });
  });
});
