/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, KibanaResponseFactory, RouteMethod } from '@kbn/core/server';
import { coreMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import type { AccessPolicy } from '@kbn/ols';

import { scopedOlsServiceMock } from '../../../authorization/ols/scoped_ols_service.mock';
import type { SecurityRequestHandlerContext, SecurityRouter } from '../../../types';
import { routeDefinitionParamsMock } from '../../index.mock';

/**
 * The access policy that the OLS route tests use for each type.
 */
export const OLS_ROUTES_POLICY: AccessPolicy = {
  generalAccess: ['none', 'use', 'edit'],
  defaultGeneralAccess: 'edit',
  entryAccess: ['use'],
  operations: {
    view: { access: 'view', privileges: { savedObject: [{ type: 'widget', operation: 'get' }] } },
    use: { access: 'use', privileges: { api: ['execute-widget'] } },
    edit: {
      access: 'edit',
      privileges: { savedObject: [{ type: 'widget', operation: 'update' }] },
    },
    delete: {
      access: 'edit',
      privileges: { savedObject: [{ type: 'widget', operation: 'delete' }] },
    },
  },
};

/**
 * Mocks for the OLS route tests.
 */
export const olsRoutesMock = {
  /**
   * Creates route definition parameters whose OLS service is scoped to a mock. The mock has
   * {@link OLS_ROUTES_POLICY} for each type, has OLS enabled, and works in the space `space-a`. It
   * needs the action `level:<access>` for each access, and `operation:<name>` for each operation.
   *
   * @returns The route parameters, the scoped OLS service mock, and a request handler context whose
   *   Saved Objects client is `savedObjectsClient`.
   */
  create: () => {
    const routeParams = routeDefinitionParamsMock.create();
    const olsService = scopedOlsServiceMock.create();
    olsService.getPolicy.mockReturnValue(OLS_ROUTES_POLICY);
    olsService.getAccessPrivilegeActions.mockImplementation((_, access) => [`level:${access}`]);
    olsService.getOperationPrivilegeActions.mockImplementation((_, names) =>
      names.map((name) => `operation:${name}`)
    );
    routeParams.getOlsService.mockReturnValue({
      asScoped: jest.fn().mockReturnValue(olsService),
    });
    routeParams.getSpaceId.mockReturnValue('space-a');

    const savedObjectsClient = savedObjectsClientMock.create();
    const core = coreMock.createRequestHandlerContext();
    const getSavedObjectsClient = jest.fn().mockReturnValue(savedObjectsClient);
    core.savedObjects.getClient = getSavedObjectsClient;
    const context: SecurityRequestHandlerContext = coreMock.createCustomRequestHandlerContext({
      core,
      licensing: licensingMock.createRequestHandlerContext(),
    });

    return { routeParams, olsService, savedObjectsClient, getSavedObjectsClient, context };
  },

  /**
   * Returns the handler that a route registered on the router mock.
   *
   * @param router The router mock.
   * @param method The HTTP method of the route.
   * @param path The path of the route.
   * @returns The route handler.
   * @throws When no route has the method and the path.
   */
  getHandler: (
    router: jest.Mocked<SecurityRouter>,
    method: Extract<RouteMethod, 'get' | 'post' | 'put'>,
    path: string
  ) => {
    // Each method has its own handler type, so each one is looked up apart.
    const getRoute = router.get.mock.calls.find(
      ([config]) => method === 'get' && config.path === path
    );
    const postRoute = router.post.mock.calls.find(
      ([config]) => method === 'post' && config.path === path
    );
    const putRoute = router.put.mock.calls.find(
      ([config]) => method === 'put' && config.path === path
    );
    if (!getRoute && !postRoute && !putRoute) {
      throw new Error(`No route for ${method} ${path}.`);
    }

    return async (
      context: SecurityRequestHandlerContext,
      request: KibanaRequest,
      response: KibanaResponseFactory
    ) => {
      if (getRoute) {
        return getRoute[1](context, request, response);
      }
      if (postRoute) {
        return postRoute[1](context, request, response);
      }
      if (putRoute) {
        return putRoute[1](context, request, response);
      }
      throw new Error(`No route for ${method} ${path}.`);
    };
  },
};
