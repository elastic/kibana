/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import { APP_ID } from '../../../../../common/constants';
import { API_VERSIONS } from '../../../../../common/entity_analytics/constants';
import { AI_AGENT_SESSIONS_RUN_URL } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { runAiAgentSessionJob } from './run_session_job';
import { isAiAgentSessionsEnabled } from './setting';

/**
 * Runs the session job for the request's space now and returns what it read and wrote. The task does
 * the same every ten minutes. A demo seed uses this so a space doesn't wait for the next run, and
 * so does a measurement. It reads the space's `config` as the task does, and runs nothing when the
 * setting is off.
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
      { version: API_VERSIONS.internal.v1, validate: false },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        try {
          const [coreStart] = await getStartServices();
          const namespace = (await context.securitySolution).getSpaceId();
          const enabled = await isAiAgentSessionsEnabled({
            repository: coreStart.savedObjects.createInternalRepository(),
            namespace,
            kibanaVersion,
          });
          if (!enabled) return response.ok({ body: { enabled: false } });
          const abort = new AbortController();
          request.events.aborted$.subscribe(() => abort.abort());
          const result = await runAiAgentSessionJob({
            esClient: coreStart.elasticsearch.client.asInternalUser,
            namespace,
            logger,
            signal: abort.signal,
            // The route always reads the whole window, so a measurement doesn't depend on an earlier run.
          });
          return response.ok({ body: { enabled: true, ...result?.stats } });
        } catch (err) {
          logger.error(`Failed to run the session job: ${err}`);
          const error = transformError(err);
          return siemResponse.error({ statusCode: error.statusCode, body: error.message });
        }
      }
    );
};
