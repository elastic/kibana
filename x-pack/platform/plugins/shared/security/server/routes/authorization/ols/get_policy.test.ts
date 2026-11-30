/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaResponseFactory } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';

import { defineGetAccessPolicyRoute } from './get_policy';
import { OLS_ROUTES_POLICY, olsRoutesMock } from './index.mock';

describe('GET /internal/security/ols/{type}/_policy', () => {
  let mocks: ReturnType<typeof olsRoutesMock.create>;
  let atSpace: jest.Mock;
  beforeEach(() => {
    mocks = olsRoutesMock.create();
    atSpace = jest.fn().mockResolvedValue({ hasAllRequested: true });
    mocks.routeParams.authz.checkPrivilegesWithRequest.mockReturnValue({
      atSpace,
      atSpaces: jest.fn(),
      globally: jest.fn(),
    });
    defineGetAccessPolicyRoute(mocks.routeParams);
  });

  const getPolicy = async () =>
    olsRoutesMock.getHandler(
      mocks.routeParams.router,
      'get',
      '/internal/security/ols/{type}/_policy'
    )(
      mocks.context,
      httpServerMock.createKibanaRequest({ params: { type: 'widget' } }),
      kibanaResponseFactory
    );

  it('returns the policy without the privileges of an operation', async () => {
    const response = await getPolicy();

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      enabled: true,
      general_access: OLS_ROUTES_POLICY.generalAccess,
      default_general_access: OLS_ROUTES_POLICY.defaultGeneralAccess,
      entry_access: OLS_ROUTES_POLICY.entryAccess,
      operations: {
        view: { access: 'view' },
        use: { access: 'use' },
        edit: { access: 'edit' },
        delete: { access: 'edit' },
      },
    });
    expect(mocks.olsService.getPolicy).toHaveBeenCalledWith('widget');
  });

  it('requires the privileges of the `view` operation in the current space', async () => {
    atSpace.mockResolvedValue({ hasAllRequested: false });

    const response = await getPolicy();

    expect(response.status).toBe(403);
    expect(mocks.olsService.getOperationPrivilegeActions).toHaveBeenCalledWith(OLS_ROUTES_POLICY, [
      'view',
    ]);
    expect(mocks.olsService.getAccessPrivilegeActions).not.toHaveBeenCalled();
    expect(atSpace).toHaveBeenCalledWith('space-a', { kibana: ['operation:view'] });
  });

  it('needs only access to the space when the `view` operation needs no feature privileges', async () => {
    // The privilege check adds the login action of the space to an empty list.
    mocks.olsService.getOperationPrivilegeActions.mockReturnValue([]);

    expect((await getPolicy()).status).toBe(200);
    expect(atSpace).toHaveBeenCalledWith('space-a', { kibana: [] });

    atSpace.mockResolvedValue({ hasAllRequested: false });
    expect((await getPolicy()).status).toBe(403);
  });

  it('reports that OLS is disabled instead of failing', async () => {
    mocks.olsService.isEnabled.mockReturnValue(false);

    const response = await getPolicy();

    expect(response.status).toBe(200);
    expect(response.payload).toEqual(expect.objectContaining({ enabled: false }));
  });
});
