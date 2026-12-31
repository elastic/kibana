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
import { merge } from 'lodash';
import qs from 'query-string';
import { hapiMocks } from '@kbn/hapi-mocks';
import { schema } from '@kbn/config-schema';
import {
  type KibanaRequest,
  type RouteMethod,
  type RouteValidationSpec,
  type KibanaRouteOptions,
  type KibanaRequestState,
} from '@kbn/core-http-server';
import { CoreKibanaRequest } from './request';
import { asSpaceId } from '@kbn/core-spaces-common';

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

export function createKibanaRequestMock<P = any, Q = any, B = any>({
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

  const request = hapiMocks.createRequest({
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
      settings: { tags: routeTags },
    },
    raw: {
      req: {
        socket,
        // these are needed to avoid an error when consuming KibanaRequest.events
        on: jest.fn(),
        off: jest.fn(),
      },
    },
  });
  // Copy nested options before Core freezes the route so callers can reuse their fixtures.
  merge(request.route.settings, { auth: routeAuth, app: kibanaRouteOptions });

  return CoreKibanaRequest.from<P, Q, B>(request, {
    params: validation.params || schema.any(),
    body: validation.body || schema.any(),
    query: validation.query || schema.any(),
  });
}

export function createFakeKibanaRequestMock({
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

  return CoreKibanaRequest.from(fakeRequest);
}
