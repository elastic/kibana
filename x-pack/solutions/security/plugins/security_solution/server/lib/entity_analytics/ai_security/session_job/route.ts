/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import { APP_ID } from '../../../../../common/constants';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { AI_AGENT_SESSIONS_RUN_URL } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { runAiAgentSessionJob } from './run_session_job';
import { ensureAiAgentSessionTaskScheduled } from './task';
import { isSessionStoreOn } from './setting';

/**
 * Runs the session job for the request's space now, as the caller, and returns what it read and
 * wrote. It also schedules the space's task, which then runs every ten minutes as the same user. A
 * demo seed calls it so a space doesn't wait for the first run, and so does a measurement. It runs
 * nothing when the space's setting is off.
 */
export const registerAiAgentSessionRunRoute = ({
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
      path: AI_AGENT_SESSIONS_RUN_URL,
      security: {
        authz: { requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`] },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            // A dry run works the summaries out from the whole window and writes nothing, and schedules nothing.
            body: buildRouteValidationWithZod(
              z.object({ dryRun: z.boolean().optional() }).optional()
            ),
          },
        },
      },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        try {
          const [coreStart, startPlugins] = await getStartServices();
          const namespace = (await context.securitySolution).getSpaceId();
          const enabled = await isSessionStoreOn({
            repository: coreStart.savedObjects.createInternalRepository(),
            namespace,
            kibanaVersion,
            logger,
          });
          const dryRun = request.body?.dryRun === true;
          // A dry run stores nothing, so it works with the setting off. A run that writes needs the setting on.
          if (!enabled && !dryRun) return response.ok({ body: { enabled: false } });
          const abort = new AbortController();
          request.events.aborted$.subscribe(() => abort.abort());
          if (startPlugins.taskManager && !dryRun) {
            await ensureAiAgentSessionTaskScheduled({
              taskManager: startPlugins.taskManager,
              namespace,
              request,
            });
          }
          const result = await runAiAgentSessionJob({
            esClient: (await context.core).elasticsearch.client.asCurrentUser,
            namespace,
            logger,
            signal: abort.signal,
            // The route always reads the whole window, so a measurement doesn't depend on an earlier run.
            dryRun,
          });
          return response.ok({
            body: {
              enabled,
              ...result?.stats,
              ...(dryRun && { summaries: result?.summaries }),
            },
          });
        } catch (err) {
          logger.error(`Failed to run the session job: ${err}`);
          const error = transformError(err);
          return siemResponse.error({ statusCode: error.statusCode, body: error.message });
        }
      }
    );
};
