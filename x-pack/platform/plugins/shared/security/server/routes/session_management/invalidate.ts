/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ReservedPrivilegesSet } from '@kbn/core-http-server';
import { z } from '@kbn/zod';

import type { RouteDefinitionParams } from '..';
import type { InvalidateSessionsFilter } from '../../session_management/session';

/**
 * Defines routes required for session invalidation.
 */
export function defineInvalidateSessionsRoutes({
  router,
  getSession,
  buildFlavor,
}: RouteDefinitionParams) {
  router.post(
    {
      path: '/api/security/session/_invalidate',
      validate: {
        body: z.discriminatedUnion('match', [
          z.object({ match: z.literal('all') }).strict(),
          z
            .object({
              match: z.literal('query'),
              query: z
                .object({
                  provider: z
                    .object({
                      type: z.string(),
                      name: z.string().optional(),
                    })
                    .strict(),
                  username: z.string().optional(),
                })
                .strict(),
            })
            .strict(),
        ]),
      },
      security: {
        authz: {
          requiredPrivileges: [ReservedPrivilegesSet.superuser],
        },
      },
      options: {
        spaceIsolated: false,
        // The invalidate session API was introduced to address situations where the session index
        // could grow rapidly - when session timeouts are disabled, or with anonymous access.
        // In the serverless environment, sessions timeouts are always be enabled, and there is no
        // anonymous access. However, keeping this endpoint available internally in serverless would
        // be useful in situations where we need to batch-invalidate user sessions.
        access: buildFlavor === 'serverless' ? 'internal' : 'public',

        summary: `Invalidate user sessions`,
      },
    },
    async (_context, request, response) => {
      return response.ok({
        body: {
          total: await getSession().invalidate(request, request.body as InvalidateSessionsFilter),
        },
      });
    }
  );
}
