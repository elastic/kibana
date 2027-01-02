/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import type { AccessPolicy } from '@kbn/ols';
import { lazySchema, savedObjectType, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '../..';
import type { ScopedOlsServiceContract } from '../../../authorization/ols/scoped_ols_service';
import { wrapIntoCustomErrorResponse } from '../../../errors';
import type { SecurityRequestHandlerContext } from '../../../types';
import { createLicensedRouteHandler } from '../../licensed_route_handler';
import { jsonFromString } from '../../schemas';

/**
 * The security config of each OLS route. The handler checks the access policy of the type and the
 * feature privileges of the caller through the OLS service.
 */
export const OLS_ROUTE_SECURITY = { authz: AuthzDisabled.delegateToOls } as const;

/**
 * The path parameters of a route for one object type.
 */
export const typeParamsSchema = lazySchema(() =>
  jsonFromString(z.strictObject({ type: savedObjectType() }))
);

/**
 * What {@link createOlsHandler} gives an OLS route handler.
 */
export interface OlsHandlerContext<P, B> {
  /** The request, with its validated path parameters and body. */
  request: KibanaRequest<P, unknown, B>;
  /** The factory for the response. */
  response: KibanaResponseFactory;
  /** The OLS service, scoped to the request. */
  olsService: ScopedOlsServiceContract;
  /** The access policy of the type in the path. */
  policy: AccessPolicy;
  /** The ID of the space that the request is for. */
  spaceId: string;
}

/**
 * Wraps an OLS route handler with the checks that each OLS route needs.
 *
 * - The route needs a valid Security license.
 * - A type without an access policy is not found.
 * - While OLS is disabled, the route is a bad request, unless `allowDisabled` is `true`.
 * - An error from the handler becomes an error response.
 *
 * @param params The route definition parameters that give the OLS service and the space ID.
 * @param handler The route logic. It runs only after the checks pass.
 * @param options.allowDisabled `true` when the route must answer while OLS is disabled.
 * @returns A licensed route handler.
 */
export const createOlsHandler = <P extends { type: string }, B>(
  { getOlsService, getSpaceId }: Pick<RouteDefinitionParams, 'getOlsService' | 'getSpaceId'>,
  handler: (params: OlsHandlerContext<P, B>) => Promise<IKibanaResponse>,
  { allowDisabled = false }: { allowDisabled?: boolean } = {}
) =>
  createLicensedRouteHandler(
    async (
      _context: SecurityRequestHandlerContext,
      request: KibanaRequest<P, unknown, B>,
      response: KibanaResponseFactory
    ) => {
      const olsService = getOlsService().asScoped(request);
      const policy = olsService.getPolicy(request.params.type);
      if (!policy) {
        return response.notFound();
      }

      if (!allowDisabled && !olsService.isEnabled()) {
        return response.badRequest({
          body: { message: 'Object-level security (OLS) is disabled.' },
        });
      }

      try {
        return await handler({
          request,
          response,
          olsService,
          policy,
          spaceId: getSpaceId(request),
        });
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    }
  );
