/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler, RouteConfig } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { ReservedPrivilegesSet } from '@kbn/core-http-server';
import type { PublicMethodsOf } from '@kbn/utility-types';

import { defineInvalidateSessionsRoutes } from './invalidate';
import type { Session } from '../../session_management';
import { sessionMock } from '../../session_management/session.mock';
import type { SecurityRequestHandlerContext, SecurityRouter } from '../../types';
import { routeDefinitionParamsMock } from '../index.mock';

describe('Invalidate sessions routes', () => {
  let router: jest.Mocked<SecurityRouter>;
  let session: jest.Mocked<PublicMethodsOf<Session>>;
  beforeEach(() => {
    const routeParamsMock = routeDefinitionParamsMock.create();
    router = routeParamsMock.router;

    session = sessionMock.create();
    routeParamsMock.getSession.mockReturnValue(session);

    defineInvalidateSessionsRoutes(routeParamsMock);
  });

  describe('invalidate sessions', () => {
    let routeHandler: RequestHandler<any, any, any, SecurityRequestHandlerContext>;
    let routeConfig: RouteConfig<any, any, any, any>;
    beforeEach(() => {
      const [extendRouteConfig, extendRouteHandler] = router.post.mock.calls.find(
        ([{ path }]) => path === '/api/security/session/_invalidate'
      )!;

      routeConfig = extendRouteConfig;
      routeHandler = extendRouteHandler;
    });

    it('correctly defines route.', () => {
      expect(routeConfig.options).toEqual({
        spaceIsolated: false,
        access: 'public',
        summary: 'Invalidate user sessions',
      });

      expect(routeConfig.security?.authz).toEqual({
        requiredPrivileges: [ReservedPrivilegesSet.superuser],
      });

      const bodySchema = (routeConfig.validate as any).body;
      expect(bodySchema.safeParse({}).success).toBe(false);
      expect(bodySchema.safeParse({ match: 'current' }).success).toBe(false);
      expect(
        bodySchema.safeParse({ match: 'all', query: { provider: { type: 'basic' } } }).success
      ).toBe(false);
      expect(bodySchema.safeParse({ match: 'query' }).success).toBe(false);
      expect(bodySchema.safeParse({ match: 'query', query: { username: 'user' } }).success).toBe(
        false
      );
      expect(
        bodySchema.safeParse({
          match: 'query',
          query: { provider: { name: 'basic1' }, username: 'user' },
        }).success
      ).toBe(false);

      expect(bodySchema.parse({ match: 'all' })).toEqual({ match: 'all' });
      expect(bodySchema.parse({ match: 'query', query: { provider: { type: 'basic' } } })).toEqual({
        match: 'query',
        query: { provider: { type: 'basic' } },
      });
      expect(
        bodySchema.parse({
          match: 'query',
          query: { provider: { type: 'basic', name: 'basic1' } },
        })
      ).toEqual({ match: 'query', query: { provider: { type: 'basic', name: 'basic1' } } });
      expect(
        bodySchema.parse({
          match: 'query',
          query: { provider: { type: 'basic' }, username: 'user' },
        })
      ).toEqual({ match: 'query', query: { provider: { type: 'basic' }, username: 'user' } });
      expect(
        bodySchema.parse({
          match: 'query',
          query: { provider: { type: 'basic', name: 'basic1' }, username: 'user' },
        })
      ).toEqual({
        match: 'query',
        query: { provider: { type: 'basic', name: 'basic1' }, username: 'user' },
      });
    });

    it('properly constructs `query` match filter.', async () => {
      session.invalidate.mockResolvedValue(30);

      const mockRequest = httpServerMock.createKibanaRequest({
        body: {
          match: 'query',
          query: { provider: { type: 'basic', name: 'basic1' }, username: 'user' },
        },
      });
      await expect(
        routeHandler(
          {} as unknown as SecurityRequestHandlerContext,
          mockRequest,
          kibanaResponseFactory
        )
      ).resolves.toEqual({
        status: 200,
        options: { body: { total: 30 } },
        payload: { total: 30 },
      });

      expect(session.invalidate).toHaveBeenCalledTimes(1);
      expect(session.invalidate).toHaveBeenCalledWith(mockRequest, {
        match: 'query',
        query: { provider: { type: 'basic', name: 'basic1' }, username: 'user' },
      });
    });

    it('properly constructs `all` match filter.', async () => {
      session.invalidate.mockResolvedValue(30);

      const mockRequest = httpServerMock.createKibanaRequest({ body: { match: 'all' } });
      await expect(
        routeHandler(
          {} as unknown as SecurityRequestHandlerContext,
          mockRequest,
          kibanaResponseFactory
        )
      ).resolves.toEqual({
        status: 200,
        options: { body: { total: 30 } },
        payload: { total: 30 },
      });

      expect(session.invalidate).toHaveBeenCalledTimes(1);
      expect(session.invalidate).toHaveBeenCalledWith(mockRequest, { match: 'all' });
    });
  });
});
