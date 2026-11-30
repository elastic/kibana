/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { AuthzDisabled } from '@kbn/core-security-server';

import { defineOlsRoutes } from '.';
import { olsRoutesMock } from './index.mock';

const ROUTES = [
  ['get', '/internal/security/ols/{type}/_policy'],
  ['post', '/internal/security/ols/{type}/_suggest_principals'],
] as const;

describe('OLS routes', () => {
  let mocks: ReturnType<typeof olsRoutesMock.create>;
  beforeEach(() => {
    mocks = olsRoutesMock.create();
    defineOlsRoutes(mocks.routeParams);
  });

  const callRoute = async (method: (typeof ROUTES)[number][0], path: string) =>
    olsRoutesMock.getHandler(mocks.routeParams.router, method, path)(
      mocks.context,
      httpServerMock.createKibanaRequest({
        params: { type: 'unknown' },
        body: { name: 'ali', size: 20 },
      }),
      kibanaResponseFactory
    );

  it.each(ROUTES)('%s %s returns 404 for a type without an access policy', async (method, path) => {
    mocks.olsService.getPolicy.mockReturnValue(undefined);

    const response = await callRoute(method, path);

    expect(response.status).toBe(404);
    expect(mocks.olsService.getPolicy).toHaveBeenCalledWith('unknown');
  });

  it('returns 400 for principal suggestions while OLS is disabled', async () => {
    mocks.olsService.isEnabled.mockReturnValue(false);

    const response = await callRoute('post', '/internal/security/ols/{type}/_suggest_principals');

    expect(response.status).toBe(400);
    expect(response.payload).toEqual({ message: 'Object-level security (OLS) is disabled.' });
    expect(mocks.routeParams.authz.checkPrivilegesWithRequest).not.toHaveBeenCalled();
  });

  it.each(ROUTES)('%s %s delegates authorization to the OLS service', (method, path) => {
    const route = mocks.routeParams.router[method].mock.calls.find(
      ([config]) => config.path === path
    );

    expect(route?.[0].security?.authz).toEqual(AuthzDisabled.delegateToOls);
    expect(route?.[0].options).toEqual({ access: 'internal' });
  });
});
