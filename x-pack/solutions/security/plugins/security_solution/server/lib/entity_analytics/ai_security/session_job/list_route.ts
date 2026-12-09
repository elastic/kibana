/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import { APP_ID } from '../../../../../common/constants';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { AI_AGENT_SESSIONS_LIST_URL } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { listSessions } from './list_sessions';
import { isSessionStoreOn } from './setting';

const filterSchema = lazySchema(() =>
  z.object({
    accounts: z.array(z.object({ tool: z.string(), email: z.string() })).optional(),
    emails: z.array(z.string()).optional(),
    hostId: z.string().optional(),
    hostName: z.string().optional(),
    userName: z.string().optional(),
    asset: z
      .object({
        agentName: z.string(),
        groupKey: z.string().min(1).max(1400).optional(),
        agentId: z.string().optional(),
        requesterEmail: z.string().optional(),
        hostId: z.string().optional(),
        userName: z.string().optional(),
      })
      .optional(),
  })
);

/**
 * The one way the page reads sessions. The mode is the space's setting unless the request names one:
 * `direct` by default, `stored` only where the setting stores summaries. Needs no Entity Store.
 */
export const registerAiAgentSessionListRoute = ({
  router,
  logger: rootLogger,
  getStartServices,
  kibanaVersion,
}: Pick<EntityAnalyticsRoutesDeps, 'router' | 'logger' | 'getStartServices'> & {
  kibanaVersion: string;
}) => {
  const logger = rootLogger.get('aiAgentSessions');
  router.versioned
    .post({
      access: 'internal',
      path: AI_AGENT_SESSIONS_LIST_URL,
      security: {
        authz: { requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`] },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(
              z.object({
                from: z.string().optional(),
                to: z.string().optional(),
                mode: z.enum(['direct', 'stored']).optional(),
                filter: filterSchema.optional(),
              })
            ),
          },
        },
      },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        try {
          const [coreStart] = await getStartServices();
          const namespace = (await context.securitySolution).getSpaceId();
          const mode =
            request.body.mode ??
            ((await isSessionStoreOn({
              repository: coreStart.savedObjects.createInternalRepository(),
              namespace,
              kibanaVersion,
              logger,
            }))
              ? 'stored'
              : 'direct');
          const abort = new AbortController();
          request.events.aborted$.subscribe(() => abort.abort());
          const result = await listSessions({
            esClient: (await context.core).elasticsearch.client.asCurrentUser,
            namespace,
            logger,
            signal: abort.signal,
            mode,
            from: request.body.from,
            to: request.body.to,
            filter: request.body.filter,
          });
          return response.ok({ body: result });
        } catch (err) {
          logger.error(`Failed to list the sessions: ${err}`);
          const error = transformError(err);
          return siemResponse.error({ statusCode: error.statusCode, body: error.message });
        }
      }
    );
};
