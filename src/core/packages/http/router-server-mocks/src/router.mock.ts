/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { URL } from 'url';
import { Socket } from 'net';
import qs from 'query-string';
import { hapiMocks } from '@kbn/hapi-mocks';
import { schema } from '@kbn/config-schema';
import {
  type IRouter,
  type KibanaRequest,
  type RouteMethod,
  type RouteValidationSpec,
  type KibanaRouteOptions,
  type KibanaRequestState,
  type KibanaResponseFactory,
} from '@kbn/core-http-server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { asSpaceId } from '@kbn/core-spaces-common';
import { createVersionedRouterMock, type MockedVersionedRouter } from './versioned_router.mock';
import { lazyObject } from '@kbn/lazy-object';

export type RouterMock = jest.Mocked<IRouter<any>> & { versioned: MockedVersionedRouter };

function createRouterMock({ routerPath = '' }: { routerPath?: string } = {}): RouterMock {
  return lazyObject({
    routerPath,
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    getRoutes: jest.fn(),
    handleLegacyErrors: jest.fn().mockImplementation((handler) => handler),
    versioned: createVersionedRouterMock(),
  });
}

/**
 * @internal
 */
export interface RequestFixtureOptions<P = any, Q = any, B = any> {
  auth?: { isAuthenticated: boolean };
  headers?: Record<string, string>;
  params?: Record<string, any>;
  body?: Record<string, any>;
  query?: Record<string, any>;
  path?: string;
  // Sets Hapi request.route.path
  routePath?: string;
  method?: RouteMethod;
  socket?: Socket;
  routeTags?: string[];
  kibanaRouteOptions?: KibanaRouteOptions;
  kibanaRequestState?: KibanaRequestState;
  routeAuthRequired?: false | 'optional';
  validation?: {
    params?: RouteValidationSpec<P>;
    query?: RouteValidationSpec<Q>;
    body?: RouteValidationSpec<B>;
  };
  spaceId?: string;
}

function createKibanaRequestMock<P = any, Q = any, B = any>({
  path = '/path',
  headers = { accept: 'something/html' },
  params = {},
  body = {},
  query = {},
  method = 'get',
  socket = new Socket(),
  routeTags,
  routeAuthRequired,
  routePath,
  validation = {},
  kibanaRouteOptions = { xsrfRequired: true, access: 'internal' },
  kibanaRequestState = {
    requestId: '123',
    requestUuid: '123e4567-e89b-12d3-a456-426614174000',
    startTime: new Date('2025-01-01T00:00:00.000Z').getTime(),
  },
  auth = { isAuthenticated: true },
  spaceId,
}: RequestFixtureOptions<P, Q, B> = {}): KibanaRequest<P, Q, B> {
  const queryString = qs.stringify(query, { sort: false });
  const url = new URL(`${path}${queryString ? `?${queryString}` : ''}`, 'http://localhost');
  // Hapi marks optional authentication with a mode, and Core reads it as `authRequired: 'optional'`.
  const routeAuth = routeAuthRequired === 'optional' ? { mode: 'optional' } : routeAuthRequired;

  const appState = spaceId
    ? { ...kibanaRequestState, spaceId: asSpaceId(spaceId) }
    : kibanaRequestState;

  return kibanaRequestFactory<P, Q, B>(
    hapiMocks.createRequest({
      app: appState,
      auth,
      headers,
      params,
      query,
      payload: body,
      path,
      method,
      url,
      route: {
        ...(routePath ? { path: routePath } : {}),
        // @ts-expect-error According to types/hapi__hapi the following settings-fields have problems:
        // - `auth` can't be a boolean, but it can according to the @hapi/hapi source (https://github.com/hapijs/hapi/blob/v18.4.2/lib/route.js#L139)
        // - `app` isn't a valid property, but it is and this was fixed in the types in v19.0.1 (https://github.com/DefinitelyTyped/DefinitelyTyped/pull/41968)
        settings: { tags: routeTags, auth: routeAuth, app: kibanaRouteOptions },
      },
      raw: {
        req: {
          socket,
          // these are needed to avoid an error when consuming KibanaRequest.events
          on: jest.fn(),
          off: jest.fn(),
        },
      },
    }),
    {
      params: validation.params || schema.any(),
      body: validation.body || schema.any(),
      query: validation.query || schema.any(),
    }
  );
}

function createFakeKibanaRequestMock({
  headers = { accept: 'something/html' },
  spaceId,
}: {
  headers?: Record<string, string>;
  spaceId?: string;
}): KibanaRequest {
  const fakeRequest = {
    headers,
    path: '/',
    ...(spaceId ? { spaceId: asSpaceId(spaceId) } : {}),
  };

  return kibanaRequestFactory(fakeRequest);
}

const createResponseFactoryMock = (): jest.Mocked<KibanaResponseFactory> =>
  lazyObject({
    ok: jest.fn(),
    created: jest.fn(),
    accepted: jest.fn(),
    noContent: jest.fn(),
    multiStatus: jest.fn(),
    notModified: jest.fn(),
    custom: jest.fn(),
    redirected: jest.fn(),
    badRequest: jest.fn(),
    unauthorized: jest.fn(),
    forbidden: jest.fn(),
    notFound: jest.fn(),
    conflict: jest.fn(),
    unprocessableContent: jest.fn(),
    customError: jest.fn(),
    file: jest.fn(),
  });

export const mockRouter = {
  create: createRouterMock,
  createKibanaRequest: createKibanaRequestMock,
  createFakeKibanaRequest: createFakeKibanaRequestMock,
  createResponseFactory: createResponseFactoryMock,
};
