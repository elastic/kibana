/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { KibanaRequest } from '@kbn/core/server';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '../../../common/constants';
import {
  INVESTIGATION_VIEW_BY_ID_URL,
  INVESTIGATION_VIEWS_URL,
} from '../../../common/investigations/constants';
import {
  createInvestigationViewRequestSchema,
  updateInvestigationViewRequestSchema,
} from '../../../common/investigations/saved_view';
import type { InvestigationRouteDependencies } from '../types';
import { handleInvestigationRouteError } from './handle_route_error';
import { INVESTIGATIONS_READ_AUTHZ } from './read_privileges';

const idParams = schema.object({ id: schema.string({ minLength: 1, maxLength: 256 }) });

export const registerInvestigationViewsRoutes = ({
  router,
  logger,
  getViewsService,
  getSpaceId,
  resolveUser,
}: InvestigationRouteDependencies) => {
  // Views are private to one user, so the caller needs a profile uid to own them.
  const requireOwner = async (request: KibanaRequest): Promise<string> => {
    const owner = (await resolveUser(request))?.profileUid;
    if (!owner) {
      throw Object.assign(new Error('Saved views need a user profile'), { name: 'NoProfile' });
    }
    return owner;
  };

  const versioned = (method: 'get' | 'post' | 'put' | 'delete', path: string, summary: string) =>
    router.versioned[method]({
      path,
      access: 'internal',
      security: INVESTIGATIONS_READ_AUTHZ,
      summary,
    });

  versioned(
    'get',
    INVESTIGATION_VIEWS_URL,
    "List the caller's investigation queue views"
  ).addVersion(
    { version: AGENTIC_INVESTIGATIONS_API_VERSION, validate: false },
    async (_context, request, response) => {
      try {
        const owner = await requireOwner(request);
        const views = await getViewsService().list(owner, getSpaceId(request));
        return response.ok({ body: { views } });
      } catch (error) {
        return handleViewError(error, response, logger);
      }
    }
  );

  versioned('post', INVESTIGATION_VIEWS_URL, 'Save an investigation queue view').addVersion(
    {
      version: AGENTIC_INVESTIGATIONS_API_VERSION,
      validate: {
        request: { body: buildRouteValidationWithZod(createInvestigationViewRequestSchema) },
      },
    },
    async (_context, request, response) => {
      try {
        const owner = await requireOwner(request);
        const view = await getViewsService().create(owner, getSpaceId(request), request.body);
        return response.ok({ body: view });
      } catch (error) {
        return handleViewError(error, response, logger);
      }
    }
  );

  versioned('put', INVESTIGATION_VIEW_BY_ID_URL, 'Update an investigation queue view').addVersion(
    {
      version: AGENTIC_INVESTIGATIONS_API_VERSION,
      validate: {
        request: {
          params: idParams,
          body: buildRouteValidationWithZod(updateInvestigationViewRequestSchema),
        },
      },
    },
    async (_context, request, response) => {
      try {
        const owner = await requireOwner(request);
        const view = await getViewsService().update(
          owner,
          getSpaceId(request),
          request.params.id,
          request.body
        );
        return response.ok({ body: view });
      } catch (error) {
        return handleViewError(error, response, logger);
      }
    }
  );

  versioned(
    'delete',
    INVESTIGATION_VIEW_BY_ID_URL,
    'Delete an investigation queue view'
  ).addVersion(
    {
      version: AGENTIC_INVESTIGATIONS_API_VERSION,
      validate: { request: { params: idParams } },
    },
    async (_context, request, response) => {
      try {
        const owner = await requireOwner(request);
        await getViewsService().delete(owner, getSpaceId(request), request.params.id);
        return response.ok({ body: { deleted: true } });
      } catch (error) {
        return handleViewError(error, response, logger);
      }
    }
  );
};

const handleViewError = (
  error: unknown,
  response: Parameters<typeof handleInvestigationRouteError>[1],
  logger: Parameters<typeof handleInvestigationRouteError>[2]
) =>
  error instanceof Error && error.name === 'NoProfile'
    ? response.badRequest({ body: { message: error.message } })
    : handleInvestigationRouteError(error, response, logger);
