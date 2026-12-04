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
import {
  AI_AGENT_SESSION_GET_URL,
  AI_AGENT_SESSIONS_FOR_ENTITY_URL,
  type AiAgentSessionGetResponse,
  type AiAgentSessionsForEntityResponse,
} from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { readAiToolsSessions, readSessionById } from './scoped_sessions';

const MAX_KEYS = 100;

const forEntitySchema = lazySchema(() =>
  z.object({
    asset: z
      .object({
        agentName: z.string().min(1).max(128),
        groupKey: z.string().min(1).max(1400).optional(),
        agentId: z.string().max(512).optional(),
        requesterEmail: z.string().max(320).optional(),
        hostId: z.string().max(512).optional(),
        userName: z.string().max(512).optional(),
      })
      .optional(),
    accounts: z
      .array(z.object({ tool: z.string().max(128), email: z.string().max(320) }))
      .max(MAX_KEYS)
      .optional(),
    emails: z.array(z.string().max(320)).max(MAX_KEYS).optional(),
    hostId: z.string().max(512).optional(),
    hostName: z.string().max(512).optional(),
    userName: z.string().max(512).optional(),
  })
);

/**
 * Two reads that build no list. One session by its ID, and the sessions of one person's accounts or one
 * machine. Each reads only the sources' records the key names, and says when a source hit a row cap.
 */
export const registerAiAgentScopedSessionRoutes = ({
  router,
  logger: rootLogger,
}: Pick<EntityAnalyticsRoutesDeps, 'router' | 'logger'>) => {
  const logger = rootLogger.get('aiAgentSessions');
  const add = <Body, Result extends { partial: boolean; queries: number }>({
    path,
    body,
    read,
  }: {
    path: string;
    body: ReturnType<typeof lazySchema>;
    read: (
      input: { esClient: never; namespace: string; signal: AbortSignal },
      body: Body
    ) => Promise<Result>;
  }) =>
    router.versioned
      .post({
        access: 'internal',
        path,
        security: {
          authz: { requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`] },
        },
      })
      .addVersion(
        {
          version: API_VERSIONS.internal.v1,
          validate: { request: { body: buildRouteValidationWithZod(body as never) } },
        },
        async (context, request, response) => {
          const siemResponse = buildSiemResponse(response);
          try {
            const abort = new AbortController();
            request.events.aborted$.subscribe(() => abort.abort());
            const startedAt = Date.now();
            const result = await read(
              {
                esClient: (await context.core).elasticsearch.client.asCurrentUser as never,
                namespace: (await context.securitySolution).getSpaceId(),
                signal: abort.signal,
              },
              request.body as Body
            );
            return response.ok({ body: { ...result, took: Date.now() - startedAt } });
          } catch (err) {
            logger.error(`Failed to read the sessions: ${err}`);
            const error = transformError(err);
            return siemResponse.error({ statusCode: error.statusCode, body: error.message });
          }
        }
      );

  add<{ sessionId: string }, Omit<AiAgentSessionGetResponse, 'took'>>({
    path: AI_AGENT_SESSION_GET_URL,
    body: lazySchema(() => z.object({ sessionId: z.string().min(1).max(512) })),
    read: async (input, { sessionId }) => {
      const { data, partial, queries } = await readSessionById(input, sessionId);
      return { summary: data, partial, queries };
    },
  });

  add<z.infer<typeof forEntitySchema>, Omit<AiAgentSessionsForEntityResponse, 'took'>>({
    path: AI_AGENT_SESSIONS_FOR_ENTITY_URL,
    body: forEntitySchema as never,
    read: async (input, filter) => {
      const { data, partial, queries } = await readAiToolsSessions(input, filter);
      return { sessions: data, partial, queries };
    },
  });
};
