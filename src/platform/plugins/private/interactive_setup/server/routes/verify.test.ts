/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IRouter, RequestHandler, RequestHandlerContext, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { z } from '@kbn/zod';

import { routeDefinitionParamsMock } from './index.mock';
import { defineVerifyRoute } from './verify';

describe('Configure routes', () => {
  let router: jest.Mocked<IRouter>;
  let mockRouteParams: ReturnType<typeof routeDefinitionParamsMock.create>;
  let mockContext: RequestHandlerContext;
  beforeEach(() => {
    mockRouteParams = routeDefinitionParamsMock.create();
    router = mockRouteParams.router;

    mockContext = {} as unknown as RequestHandlerContext;

    defineVerifyRoute(mockRouteParams);
  });

  describe('#verify', () => {
    let routeHandler: RequestHandler<any, any, any>;
    let routeConfig: RouteConfig<any, any, any, any>;

    beforeEach(() => {
      const [verifyRouteConfig, verifyRouteHandler] = router.post.mock.calls.find(
        ([{ path }]) => path === '/internal/interactive_setup/verify'
      )!;

      routeConfig = verifyRouteConfig;
      routeHandler = verifyRouteHandler;
    });

    it('correctly defines route.', () => {
      expect(routeConfig.options).toBeUndefined();
      expect(routeConfig.security?.authc).toEqual(
        expect.objectContaining({
          enabled: false,
          reason: expect.any(String),
        })
      );

      const bodySchema = (routeConfig.validate as any).body as z.ZodType;
      expect(bodySchema.safeParse({}).success).toBe(false);
      expect(bodySchema.safeParse({ code: null }).success).toBe(false);
      expect(bodySchema.safeParse({ code: 123456 }).success).toBe(false);
      expect(bodySchema.safeParse({ code: '123456', extra: true }).success).toBe(false);
      expect(bodySchema.parse({ code: '' })).toEqual({ code: '' });
      expect(bodySchema.parse({ code: '123456' })).toEqual({ code: '123456' });
    });

    it('fails if verification code is invalid.', async () => {
      mockRouteParams.verificationCode.verify.mockReturnValue(false);

      const mockRequest = httpServerMock.createKibanaRequest({
        body: { code: '123456' },
      });

      await expect(routeHandler(mockContext, mockRequest, kibanaResponseFactory)).resolves.toEqual(
        expect.objectContaining({
          status: 403,
        })
      );
    });

    it('succeeds if verification code is valid.', async () => {
      mockRouteParams.verificationCode.verify.mockReturnValue(true);

      const mockRequest = httpServerMock.createKibanaRequest({
        body: { code: '123456' },
      });

      await expect(routeHandler(mockContext, mockRequest, kibanaResponseFactory)).resolves.toEqual(
        expect.objectContaining({
          status: 204,
        })
      );
    });
  });
});
