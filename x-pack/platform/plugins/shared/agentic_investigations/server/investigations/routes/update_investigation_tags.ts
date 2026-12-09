/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { AGENTIC_INVESTIGATIONS_API_VERSION } from '../../../common/constants';
import {
  INVESTIGATIONS_TAGS_BULK_UPDATE_URL,
  INVESTIGATIONS_TAGS_RENAME_URL,
  INVESTIGATION_TAGS_URL,
} from '../../../common/investigations/constants';
import { listInvestigationsQuerySchema } from '../../../common/investigations/investigation';
import { normalizeTag } from '../../../common/investigations/tags';
import {
  bulkUpdateInvestigationTagsRequestSchema,
  renameInvestigationTagRequestSchema,
  updateInvestigationTagsRequestSchema,
} from '../../../common/investigations/tags_change';
import { assignConversationRequestParamsSchema } from '../../../common/assignments/assignment';
import { INVESTIGATIONS_API_PRIVILEGE_MANAGE } from '../constants';
import { InvalidTagsError } from '../services/errors';
import type { InvestigationRouteDependencies } from '../types';
import { handleInvestigationRouteError } from './handle_route_error';

const manageSecurity = { authz: { requiredPrivileges: [INVESTIGATIONS_API_PRIVILEGE_MANAGE] } };

/** Rename walks the matching investigations a page at a time; the list API caps at 1000. */
const RENAME_PAGE_SIZE = 100;
const RENAME_MAX_PAGES = 10;

export const registerUpdateInvestigationTagsRoutes = ({
  router,
  logger,
  getInvestigationStatusService,
  getInvestigationsQueryService,
}: InvestigationRouteDependencies) => {
  router.versioned
    .put({
      path: INVESTIGATION_TAGS_URL,
      access: 'internal',
      security: manageSecurity,
      summary: 'Add and remove the tags of an investigation',
    })
    .addVersion(
      {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        validate: {
          request: {
            params: buildRouteValidationWithZod(assignConversationRequestParamsSchema),
            body: buildRouteValidationWithZod(updateInvestigationTagsRequestSchema),
          },
        },
      },
      async (_context, request, response) => {
        try {
          const body = await getInvestigationStatusService!().updateTags(
            request,
            request.params.id,
            request.body
          );
          getInvestigationsQueryService().invalidateCandidates();
          return response.ok({ body });
        } catch (error) {
          return handleInvestigationRouteError(error, response, logger);
        }
      }
    );

  router.versioned
    .post({
      path: INVESTIGATIONS_TAGS_BULK_UPDATE_URL,
      access: 'internal',
      security: manageSecurity,
      summary: 'Add and remove tags on several investigations',
    })
    .addVersion(
      {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        validate: {
          request: { body: buildRouteValidationWithZod(bulkUpdateInvestigationTagsRequestSchema) },
        },
      },
      async (_context, request, response) => {
        try {
          const { ids, ...change } = request.body;
          const body = await getInvestigationStatusService!().bulkUpdateTags(request, ids, change);
          getInvestigationsQueryService().invalidateCandidates();
          return response.ok({ body });
        } catch (error) {
          return handleInvestigationRouteError(error, response, logger);
        }
      }
    );

  router.versioned
    .post({
      path: INVESTIGATIONS_TAGS_RENAME_URL,
      access: 'internal',
      security: manageSecurity,
      summary: 'Rename or merge a tag on every investigation that has it',
    })
    .addVersion(
      {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
        validate: {
          request: { body: buildRouteValidationWithZod(renameInvestigationTagRequestSchema) },
        },
      },
      async (_context, request, response) => {
        try {
          const { from, to } = request.body;
          const normalizedFrom = normalizeTag(from);
          if ('error' in normalizedFrom) {
            throw new InvalidTagsError([{ input: from, error: normalizedFrom.error }]);
          }
          const ids: string[] = [];
          for (let page = 1; page <= RENAME_MAX_PAGES; page++) {
            const { results, pagination } = await getInvestigationsQueryService().list(
              request,
              listInvestigationsQuerySchema.parse({
                tag: normalizedFrom.tag,
                page,
                per_page: RENAME_PAGE_SIZE,
              })
            );
            ids.push(...results.map(({ id }) => id));
            if (page * RENAME_PAGE_SIZE >= pagination.total) {
              break;
            }
          }
          const body = await getInvestigationStatusService!().renameTag(request, ids, from, to);
          getInvestigationsQueryService().invalidateCandidates();
          return response.ok({ body });
        } catch (error) {
          return handleInvestigationRouteError(error, response, logger);
        }
      }
    );
};
