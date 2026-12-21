/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpResources, HttpResourcesRequestHandler, RouteConfig } from '@kbn/core/server';
import { httpResourcesMock, httpServerMock } from '@kbn/core/server/mocks';
import type { ZodType } from '@kbn/zod';

import { defineCaptureURLRoutes } from './capture_url';
import type { SecurityRequestHandlerContext } from '../../types';
import { routeDefinitionParamsMock } from '../index.mock';

describe('Capture URL view routes', () => {
  let httpResources: jest.Mocked<HttpResources>;
  beforeEach(() => {
    const routeParamsMock = routeDefinitionParamsMock.create();
    httpResources = routeParamsMock.httpResources;

    defineCaptureURLRoutes(routeParamsMock);
  });

  let routeHandler: HttpResourcesRequestHandler<any, any, any>;
  let routeConfig: RouteConfig<any, any, any, 'get'>;
  beforeEach(() => {
    const [viewRouteConfig, viewRouteHandler] = httpResources.register.mock.calls.find(
      ([{ path }]) => path === '/internal/security/capture-url'
    )!;

    routeConfig = viewRouteConfig;
    routeHandler = viewRouteHandler;
  });

  it('correctly defines route.', () => {
    expect(routeConfig.options).toEqual({ excludeFromOAS: true });

    expect(routeConfig.security).toEqual(
      expect.objectContaining({
        authc: { enabled: false, reason: expect.any(String) },
        authz: {
          enabled: false,
          reason: expect.any(String),
        },
      })
    );

    expect(routeConfig.validate).toEqual({
      body: undefined,
      query: expect.objectContaining({ parse: expect.any(Function) }),
      params: undefined,
    });

    const queryValidator = (routeConfig.validate as any).query as ZodType;
    expect(queryValidator.parse(undefined)).toEqual({});
    expect(queryValidator.parse({})).toEqual({});
    expect(queryValidator.parse({ next: '/some-url', something: 'something' })).toEqual({
      next: '/some-url',
    });
    expect(queryValidator.parse({ next: '' })).toEqual({ next: '' });
    expect(queryValidator.parse({ next: 'x'.repeat(2049) })).toEqual({ next: 'x'.repeat(2049) });
    expect(queryValidator.safeParse({ next: 1 }).success).toBe(false);
    expect(queryValidator.safeParse({ next: null }).success).toBe(false);
  });

  it('renders view.', async () => {
    const request = httpServerMock.createKibanaRequest();
    const responseFactory = httpResourcesMock.createResponseFactory();

    await routeHandler({} as unknown as SecurityRequestHandlerContext, request, responseFactory);

    expect(responseFactory.renderAnonymousCoreApp).toHaveBeenCalledWith();
  });
});
