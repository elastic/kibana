/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'node:path';
import { schema } from '@kbn/config-schema';
import type { IRouter, KibanaRequest, RouteSecurity } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { MAX_MEMORY_ID_LENGTH } from '@kbn/context-engine-common';
import {
  AI_INDEX_API_VERSION,
  MAX_MEMORY_AI_INDEX_IDS,
  MAX_MEMORY_USER_ID_LENGTH,
  MAX_SESSION_MEMORY_LIST_SIZE,
  SESSION_MEMORY_LIST_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { validateNonBlank } from '../../common/validation';
import type { SessionMemoryClient } from '../session_memory_client/client';
import { formatEsError } from '../utils/format_es_error';
import { CONTEXT_ENGINE_DOCS_NOTE } from './constants';
import { toMemoryErrorResponse } from './memory_write';
import { errorResponseSchema } from './schemas/ai_indices_schema';

/** `manageMemory` is declared so the API docs list it; the session memory client enforces it. */
const MEMORY_READ_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [apiPrivileges.readContextEngine],
    extendedPrivileges: [apiPrivileges.manageMemory],
  },
};

const listMemoriesQuerySchema = schema.object({
  user_id: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_MEMORY_USER_ID_LENGTH,
      validate: validateNonBlank,
      meta: {
        description:
          'The user to read for, as a Kibana user profile UID, or `service_account:<id>` for a service account. Omit this field to use the caller. Naming another user requires `contextEngine:manage_memory`.',
      },
    })
  ),
  session_id: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_MEMORY_ID_LENGTH,
      validate: validateNonBlank,
      meta: { description: 'Only the memories of this session.' },
    })
  ),
});

const listMemoriesResponseSchema = () =>
  schema.object(
    {
      memories: schema.arrayOf(
        schema.object({
          id: schema.string({
            meta: {
              description:
                'The memory id. Use it to revise the memory with `_remember` or remove it with `_forget`.',
            },
          }),
          session_id: schema.string({
            meta: { description: 'The session the memory belongs to.' },
          }),
          ai_index_ids: schema.arrayOf(schema.string(), {
            maxSize: MAX_MEMORY_AI_INDEX_IDS,
            meta: {
              description:
                'The AI indices that dreaming promotes the memory into. Empty when the memory is not tagged with any AI index.',
            },
          }),
          date: schema.string({
            meta: { description: 'When the memory was last revised, as an ISO 8601 timestamp.' },
          }),
          content: schema.string({ meta: { description: 'The remembered text.' } }),
          attributes: schema.maybe(
            schema.recordOf(schema.string(), schema.string(), {
              meta: {
                description:
                  'The attributes stored with the memory. Left out when the memory has none.',
              },
            })
          ),
        }),
        {
          maxSize: MAX_SESSION_MEMORY_LIST_SIZE,
          meta: {
            description: `The user's live memories in full, most recently revised first. A list shorter than ${MAX_SESSION_MEMORY_LIST_SIZE} is complete. A list of ${MAX_SESSION_MEMORY_LIST_SIZE} may have left older memories out.`,
          },
        }
      ),
    },
    { meta: { description: "A user's live session memories." } }
  );

/** Registers the public route that lists a user's live session memories. */
export const registerSessionMemoryListRoute = ({
  router,
  getSessionMemoryClient,
}: {
  router: IRouter;
  getSessionMemoryClient: (request: KibanaRequest) => Promise<SessionMemoryClient>;
}) => {
  router.versioned
    .get({
      path: SESSION_MEMORY_LIST_PATH,
      security: MEMORY_READ_SECURITY,
      access: 'public',
      summary: 'List session memories',
      description: [
        `Lists a user's live session memories in this space in full, most recently revised first. Each memory is its latest revision: a forgotten memory is left out, and a memory revised into another session is listed under the new session. Narrow the list to one session with \`session_id\`. The list is not paged: it returns every memory that matches, up to ${MAX_SESSION_MEMORY_LIST_SIZE}. A list shorter than that is complete, and a list of ${MAX_SESSION_MEMORY_LIST_SIZE} may have left older memories out.`,
        "Requires the `contextEngine:read` privilege. Without `user_id` the route lists the caller's own memories, keyed by its user profile, or by `service_account:<id>` for a service account. Any other caller without a user profile gets a 403. Naming another user in `user_id` also requires `contextEngine:manage_memory`.",
        'After route authorization (`contextEngine:read`), validation, and feature-flag checks pass, the route writes one `memory_list` audit event per request, including failures such as a forbidden `user_id`.',
        'A memory shows up after its background write completes and Elasticsearch refreshes, usually within a second.',
        'Returns 429 when Elasticsearch rejects the request because it is overloaded; retry with backoff.',
        'Returns a 404 response when Context Engine is turned off in this space (`contextEngine:enabled`) or memory is turned off (`contextEngine:memoryEnabled`).',
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.7.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: { query: listMemoriesQuerySchema },
          response: {
            200: {
              body: listMemoriesResponseSchema,
              description: "The user's live session memories.",
            },
            403: {
              body: errorResponseSchema,
              description:
                '`user_id` is missing and the caller has no user profile and is not a service account, or `user_id` names another user and the caller lacks `contextEngine:manage_memory`.',
            },
            404: {
              body: errorResponseSchema,
              description: 'Context Engine or memory is turned off in this space.',
            },
            429: {
              body: errorResponseSchema,
              description:
                'Elasticsearch rejected the request because it is overloaded; retry with backoff.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/session_memory_list.yaml'),
        },
      },
      async (_ctx, request, response) => {
        const { user_id: userId, session_id: sessionId } = request.query;
        try {
          const client = await getSessionMemoryClient(request);
          const memories = await client.listMemories({ userId, sessionId });
          return response.ok({
            body: {
              memories: memories.map((memory) => ({
                id: memory.id,
                session_id: memory.sessionId,
                ai_index_ids: memory.aiIndexIds,
                date: memory.revisedAt,
                content: memory.content,
                ...(Object.keys(memory.attributes).length > 0 && {
                  attributes: { ...memory.attributes },
                }),
              })),
            },
          });
        } catch (error) {
          if (isResponseError(error) && error.statusCode === 429) {
            return response.customError({
              statusCode: 429,
              body: { message: formatEsError(error) },
            });
          }
          return toMemoryErrorResponse(error, response);
        }
      }
    );
};
