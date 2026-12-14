/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { kibanaResponseFactory } from '@kbn/core/server';
import type { RouteOptions } from '.';
import { setOrganizationAccessRoute } from './organization_access_route';

const getRouteHandler = () => {
  const router = httpServiceMock.createSetupContract().createRouter();
  setOrganizationAccessRoute({ router } as unknown as RouteOptions);
  return router.versioned.get.mock.results[0].value.addVersion.mock.calls[0][1];
};

const callRoute = (core: ReturnType<typeof coreMock.createRequestHandlerContext>) =>
  getRouteHandler()(
    coreMock.createCustomRequestHandlerContext({ core }),
    httpServerMock.createKibanaRequest({ method: 'get' }),
    kibanaResponseFactory
  );

describe('GET /internal/cloud/organization_access', () => {
  it('returns what UIAM grants the current user', async () => {
    const core = coreMock.createRequestHandlerContext();
    core.security.authz.uiam!.canViewBillingDetails.mockResolvedValue(true);

    const response = await callRoute(core);

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({
      access: { canViewBillingDetails: true, canInviteOrganizationMembers: false },
    });
  });

  it('returns null when Kibana is not configured to use UIAM', async () => {
    const core = coreMock.createRequestHandlerContext();
    core.security.authz.uiam = null;

    const response = await callRoute(core);

    expect(response.status).toBe(200);
    expect(response.payload).toEqual({ access: null });
  });
});
