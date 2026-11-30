/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type {
  IKibanaResponse,
  IRouter,
  KibanaRequest,
  KibanaResponseFactory,
  RequestHandlerContext,
} from '@kbn/core/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { CHANGE_HISTORY_INSIGHTS_API_BASE_PATH } from '../../common';
import type { InsightsService } from '../services/insights_service';
import type { ProviderRequestContext } from '../types';
import {
  objectInsightsQuerySchema,
  objectParamsSchema,
  providerParamsSchema,
  searchObjectsQuerySchema,
} from './schemas';

export interface RouteServices {
  readonly insights: InsightsService;
  readonly spaces: SpacesPluginStart | undefined;
}

const ROUTE_SECURITY = {
  authz: {
    enabled: false,
    reason:
      'Delegates authorization to registered insights providers and their required privileges',
  },
} as const;

const PROVIDERS_PATH = `${CHANGE_HISTORY_INSIGHTS_API_BASE_PATH}/providers`;

const respond = async (
  res: KibanaResponseFactory,
  getBody: () => Promise<object>
): Promise<IKibanaResponse> => {
  try {
    return res.ok({ body: await getBody() });
  } catch (error) {
    if (!Boom.isBoom(error)) throw error;
    return res.customError({
      statusCode: error.output.statusCode,
      body: { message: error.output.payload.message },
    });
  }
};

export const registerRoutes = ({
  router,
  getServices,
}: {
  readonly router: IRouter<RequestHandlerContext>;
  readonly getServices: () => Promise<RouteServices>;
}): void => {
  const getContext = async (
    ctx: RequestHandlerContext,
    request: KibanaRequest
  ): Promise<{ readonly insights: InsightsService; readonly context: ProviderRequestContext }> => {
    const [{ insights, spaces }, core] = await Promise.all([getServices(), ctx.core]);
    return {
      insights,
      context: {
        request,
        spaceId: spaces?.spacesService.getSpaceId(request) ?? 'default',
        esClient: { asCurrentUser: core.elasticsearch.client.asCurrentUser },
        savedObjectsClient: core.savedObjects.client,
      },
    };
  };

  router.get(
    { path: PROVIDERS_PATH, validate: false, security: ROUTE_SECURITY },
    async (ctx, req, res) => {
      const { insights, context } = await getContext(ctx, req);
      return respond(res, () => insights.listProviders(context));
    }
  );

  router.get(
    {
      path: `${PROVIDERS_PATH}/{providerId}/objects`,
      validate: { request: { params: providerParamsSchema, query: searchObjectsQuerySchema } },
      security: ROUTE_SECURITY,
    },
    async (ctx, req, res) => {
      const { insights, context } = await getContext(ctx, req);
      return respond(res, () =>
        insights.searchProviderObjects(context, { ...req.params, ...req.query })
      );
    }
  );

  router.get(
    {
      path: `${PROVIDERS_PATH}/{providerId}/objects/{objectId}`,
      validate: { request: { params: objectParamsSchema, query: objectInsightsQuerySchema } },
      security: ROUTE_SECURITY,
    },
    async (ctx, req, res) => {
      const { insights, context } = await getContext(ctx, req);
      return respond(res, () =>
        insights.getObjectInsights(context, { ...req.params, ...req.query })
      );
    }
  );
};
