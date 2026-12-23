/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'node:path';
import { schema, type Type } from '@kbn/config-schema';
import type { IRouter, KibanaRequest, RouteSecurity } from '@kbn/core/server';
import {
  MAX_KI_CONTENT_LENGTH,
  MAX_MEMORY_ID_LENGTH,
  MAX_SESSION_MEMORY_ATTRIBUTES,
  MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH,
  MAX_SESSION_MEMORY_ATTRIBUTE_VALUE_LENGTH,
  MAX_SESSION_MEMORY_FORGET_IDS,
  RECALL_AI_INDEX_PREFIX,
  type AiIndexRecallResult,
  type ForgetResponse,
  type SessionMemoryExistsResponse,
} from '@kbn/context-engine-common';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_SESSION_MEMORY_EXISTS_PATH,
  MAX_AI_INDEX_ID_LENGTH,
  MAX_MEMORY_AI_INDEX_IDS,
  MAX_MEMORY_USER_ID_LENGTH,
  MAX_RECALL_INCLUDE_ENTRY_LENGTH,
  MAX_SESSION_EVENT_TIMESTAMP_LENGTH,
  SESSION_MEMORY_FORGET_PATH,
  SESSION_MEMORY_REMEMBER_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { MAX_KI_ID_LENGTH } from '../../common/step_types/ki';
import { validateAiIndexId, validateNonBlank, validateStoredDate } from '../../common/validation';
import type { SessionMemoryClient } from '../session_memory_client/client';
import { validateForgetAiIndexSource } from '../session_memory_client/forget_items';
import { CONTEXT_ENGINE_DOCS_NOTE } from './constants';
import { MEMORY_WRITE_SECURITY, toMemoryErrorResponse } from './memory_write';
import { aiIndexIdParamsSchema, errorResponseSchema } from './schemas/ai_indices_schema';

const EXISTS_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.readContextEngine] },
};

const rememberBodySchema = schema.object({
  id: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_MEMORY_ID_LENGTH,
      validate: validateNonBlank,
      meta: {
        description:
          'The id of an existing memory to revise. The revision replaces the memory in full, except that an omitted `occurred_at` keeps the date of the memory it revises. It returns 404 if the memory does not exist, was forgotten, or belongs to another user or space. Omit this field to generate a new id.',
      },
    })
  ),
  session_id: schema.string({
    minLength: 1,
    maxLength: MAX_MEMORY_ID_LENGTH,
    validate: validateNonBlank,
    meta: { description: 'The session the memory comes from.' },
  }),
  user_id: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_MEMORY_USER_ID_LENGTH,
      validate: validateNonBlank,
      meta: {
        description:
          'The user the memory belongs to, as a Kibana user profile UID, or `service_account:<id>` for a service account. Omit this field to use the caller. Naming another user requires `contextEngine:manage_memory`.',
      },
    })
  ),
  ai_index_ids: schema.maybe(
    schema.arrayOf(
      schema.string({
        minLength: 1,
        maxLength: MAX_AI_INDEX_ID_LENGTH,
        validate: validateAiIndexId,
      }),
      {
        maxSize: MAX_MEMORY_AI_INDEX_IDS,
        meta: {
          description:
            'The AI indices that dreaming promotes the memory into. Each must exist in this space, and the caller requires the Elasticsearch `write` privilege on its backing index.',
        },
      }
    )
  ),
  content: schema.string({
    minLength: 1,
    maxLength: MAX_KI_CONTENT_LENGTH,
    validate: validateNonBlank,
    meta: {
      description: 'The memory text. Elasticsearch indexes this field for semantic search.',
    },
  }),
  occurred_at: schema.maybe(
    schema.string({
      maxLength: MAX_SESSION_EVENT_TIMESTAMP_LENGTH,
      validate: validateStoredDate,
      meta: {
        description:
          'When the memory happened, as an ISO 8601 date and time with an offset or `Z`, such as `2026-11-16T09:58:00.000Z`. A date and time without one is read in the time zone of the Kibana server. Set it when you import a memory from the past, so dreaming works out relative dates in it, such as "yesterday", from this date and not from the save time. If you omit it, the memory counts as having happened when it was saved, and a revision keeps the date of the memory it revises. A revision can set or replace the date but cannot clear it.',
      },
    })
  ),
  attributes: schema.maybe(
    schema.recordOf(
      schema.string({
        minLength: 1,
        maxLength: MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH,
        validate: validateNonBlank,
      }),
      schema.string({ maxLength: MAX_SESSION_MEMORY_ATTRIBUTE_VALUE_LENGTH }),
      {
        validate: (attributes) =>
          Object.keys(attributes).length > MAX_SESSION_MEMORY_ATTRIBUTES
            ? `must have at most ${MAX_SESSION_MEMORY_ATTRIBUTES} attributes`
            : undefined,
        meta: {
          description: `String hints about the memory for dreaming. Accepts up to ${MAX_SESSION_MEMORY_ATTRIBUTES} entries, with non-blank keys of 1 to ${MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH} characters.`,
        },
      }
    )
  ),
});

const rememberResponseSchema = () =>
  schema.object({
    id: schema.string({
      meta: { description: 'The id of the memory. Pass it as `id` to revise the memory.' },
    }),
  });

const aiIndexSource = schema.boundedString({
  minLength: RECALL_AI_INDEX_PREFIX.length + 1,
  maxLength: MAX_RECALL_INCLUDE_ENTRY_LENGTH,
  validate: validateForgetAiIndexSource,
  meta: { description: 'A concrete AI index from `_recall`, as `ai_index:<ai_index_id>`.' },
}) as Type<AiIndexRecallResult['source']>;

const forgetBodySchema = schema.object({
  user_id: schema.maybe(
    schema.boundedString({
      minLength: 1,
      maxLength: MAX_MEMORY_USER_ID_LENGTH,
      validate: validateNonBlank,
      meta: {
        description:
          'The owner of the session memories. Defaults to the caller. Naming another user requires `contextEngine:manage_memory`. This field does not restrict KI deletion.',
      },
    })
  ),
  items: schema.arrayOf(
    schema.oneOf([
      schema.object({
        source: schema.literal('session_memory'),
        id: schema.boundedString({
          minLength: 1,
          maxLength: MAX_MEMORY_ID_LENGTH,
          validate: validateNonBlank,
        }),
      }),
      schema.object({
        source: aiIndexSource,
        id: schema.boundedString({
          minLength: 1,
          maxLength: MAX_KI_ID_LENGTH,
          validate: validateNonBlank,
        }),
      }),
    ]),
    {
      minSize: 1,
      maxSize: MAX_SESSION_MEMORY_FORGET_IDS,
      meta: {
        description:
          'The `source` and `id` of each item to forget. The limit applies before duplicate pairs are removed.',
      },
    }
  ),
});

const existsResponseSchema = () =>
  schema.object({
    exists: schema.boolean({
      meta: {
        description:
          'True when the caller saved a session memory for this AI index, including one forgotten later.',
      },
    }),
  });

const forgetResponseSchema = () =>
  schema.object(
    {
      results: schema.arrayOf(
        schema.object({
          source: schema.oneOf([schema.literal('session_memory'), aiIndexSource]),
          id: schema.string({ meta: { description: 'The session memory or KI id.' } }),
          outcome: schema.oneOf(
            [
              schema.literal('forgotten'),
              schema.literal('already_forgotten'),
              schema.literal('not_found'),
              schema.literal('failed'),
            ],
            {
              meta: {
                description:
                  '`forgotten` if the item was soft-deleted, `already_forgotten` if it was already deleted, `not_found` if missing or inaccessible, or `failed` if the operation failed.',
              },
            }
          ),
          error: schema.maybe(
            schema.string({
              meta: {
                description: 'The error for an item with outcome `failed`.',
              },
            })
          ),
        }),
        {
          maxSize: MAX_SESSION_MEMORY_FORGET_IDS,
          meta: { description: 'One result per unique `source` and `id` pair, in request order.' },
        }
      ),
    },
    { meta: { description: 'The outcome for each requested session memory or KI.' } }
  );

/** Registers the public `_remember` and `_forget` routes and the internal `_exists` route. */
export const registerSessionMemoryRoutes = ({
  router,
  getSessionMemoryClient,
}: {
  router: IRouter;
  getSessionMemoryClient: (request: KibanaRequest) => Promise<SessionMemoryClient>;
}) => {
  router.versioned
    .post({
      path: SESSION_MEMORY_REMEMBER_PATH,
      security: MEMORY_WRITE_SECURITY,
      access: 'public',
      summary: 'Remember a session memory',
      description: [
        'Writes one memory to the session memory store. Pass `id` to revise an existing memory. The revision replaces the memory in full, except that an omitted `occurred_at` keeps the date of the memory it revises.',
        'Returns 202 with the memory id and writes the memory in the background, because semantic indexing runs inside the write. The memory becomes searchable after the background write completes and Elasticsearch refreshes, so revising a memory immediately after creating it can return 404 until the write is visible.',
        'Requires the `contextEngine:write` privilege. Without `user_id`, the route writes the memory for the caller, keyed by its user profile, or by `service_account:<id>` for a service account. Any other caller without a user profile gets a 403. Naming another user in `user_id` also requires `contextEngine:manage_memory`.',
        'Each AI index in `ai_index_ids` must exist in this space, and the caller requires the Elasticsearch `write` privilege on its backing index. Otherwise, the route rejects the request and writes nothing.',
        'After authorization, validation, and feature-flag checks pass, the route writes one `memory_remember` audit event per request, when the background write finishes or when it rejects the request. The route does not report a failed background write in the response. Instead, it logs the error to the Kibana logs and writes a failure audit event.',
        'Returns 429 with a `Retry-After` header when this Kibana instance is at its in-flight background write limit.',
        'Returns a 404 response when Context Engine is turned off in this space (`contextEngine:enabled`), when memory is turned off (`contextEngine:memoryEnabled`), when an AI index in `ai_index_ids` does not exist, or when `id` does not match an active memory of the target user in this space.',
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
          request: { body: rememberBodySchema },
          response: {
            202: {
              body: rememberResponseSchema,
              description:
                'The route accepted the memory and is writing it in the background. It becomes searchable after the write completes.',
            },
            403: {
              body: errorResponseSchema,
              description:
                '`user_id` is missing and the caller has no user profile and is not a service account, `user_id` names another user and the caller lacks `contextEngine:manage_memory`, or the caller cannot write to one of the AI indices.',
            },
            404: {
              body: errorResponseSchema,
              description:
                'Context Engine or memory is turned off, an AI index does not exist, or `id` does not match an active memory of the target user in this space.',
            },
            429: {
              body: errorResponseSchema,
              description:
                'Too many background memory writes are already in progress on this Kibana instance. Retry after the `Retry-After` interval.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/session_memory_remember.yaml'),
        },
      },
      async (_ctx, request, response) => {
        const {
          id,
          session_id: sessionId,
          user_id: userId,
          ai_index_ids: aiIndexIds,
          content,
          attributes,
          occurred_at: occurredAt,
        } = request.body;
        try {
          const client = await getSessionMemoryClient(request);
          const body = await client.remember({
            id,
            sessionId,
            userId,
            aiIndexIds,
            content,
            attributes,
            occurredAt,
          });
          return response.accepted({ body });
        } catch (error) {
          return toMemoryErrorResponse(error, response);
        }
      }
    );

  router.versioned
    .post({
      path: SESSION_MEMORY_FORGET_PATH,
      security: MEMORY_WRITE_SECURITY,
      access: 'public',
      summary: 'Forget session memories and Knowledge Indicators',
      description: [
        'Requires `contextEngine:write`. Pass the `source` and `id` from `_recall` for each session memory or Knowledge Indicator (KI). Session events and `ai_index:*` are not valid targets.',
        "For `session_memory`, `user_id` defaults to the caller's user profile UID or `service_account:<id>`. Naming another user requires `contextEngine:manage_memory`. Memories outside the target user and space return `not_found`. A tombstone hides the memory after the next Elasticsearch refresh. A recently saved memory can return `not_found` until its write is visible.",
        'For `ai_index:<ai_index_id>`, the route soft-deletes the KI as the caller, who needs permission to read and modify the backing document. Deleting a shared KI affects everyone, regardless of `user_id`. With memory enabled, deleting a dreamed fact or entity also deletes its linked relationships.',
        'The route returns an outcome for each distinct item. A failed item does not roll back other deletions. If the entire session store operation fails, a memory-only request fails, but a mixed request reports `failed` for the memories and still attempts the KIs.',
        'The route audits session memories as `memory_forget` and KIs as `ki_delete`. Forgetting still works when memory is turned off.',
        'Returns a 404 response when Context Engine is turned off in this space (`contextEngine:enabled`).',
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
          request: { body: forgetBodySchema },
          response: {
            200: {
              body: forgetResponseSchema,
              description: 'The outcome for each distinct session memory or KI.',
            },
            403: {
              body: errorResponseSchema,
              description:
                'The caller lacks `contextEngine:write`, or a session memory request cannot resolve or authorize the target user.',
            },
            404: {
              body: errorResponseSchema,
              description: 'Context Engine is turned off in this space.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/session_memory_forget.yaml'),
        },
      },
      async (_ctx, request, response) => {
        const { user_id: userId, items } = request.body;
        try {
          const client = await getSessionMemoryClient(request);
          const body: ForgetResponse = { results: await client.forget({ userId, items }) };
          return response.ok({ body });
        } catch (error) {
          return toMemoryErrorResponse(error, response);
        }
      }
    );

  router.versioned
    .get({
      path: AI_INDEX_SESSION_MEMORY_EXISTS_PATH,
      security: EXISTS_SECURITY,
      access: 'internal',
      summary: 'Check whether the caller saved a session memory for an AI index',
      description: [
        'Returns `exists: true` when the caller (its user profile, or the service account itself) saved a session memory for this AI index in this space. A memory forgotten later still counts, because it shows that an agent wrote for this AI index.',
        "Reads only the caller's own memories, so it requires only the `contextEngine:read` privilege. It matches the AI index id against the memories that retention still keeps and does not check that the AI index exists. An id with no memories returns `exists: false`. A deleted AI index can still return `exists: true` until retention removes its memories.",
        'A memory shows up after the background write completes and Elasticsearch refreshes, usually within a second. It stops counting once data stream retention removes all of its revisions.',
        'Returns 403 when the caller has no user profile and is not a service account. Returns 404 when Context Engine is turned off in this space (`contextEngine:enabled`) or memory is turned off (`contextEngine:memoryEnabled`).',
      ].join('\n\n'),
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema },
          response: {
            200: {
              body: existsResponseSchema,
              description: 'Whether the caller saved a session memory for the AI index.',
            },
            403: {
              body: errorResponseSchema,
              description: 'The caller has no user profile and is not a service account.',
            },
            404: {
              body: errorResponseSchema,
              description: 'Context Engine or memory is turned off.',
            },
          },
        },
      },
      async (_ctx, request, response) => {
        const { aiIndexId } = request.params;
        try {
          const client = await getSessionMemoryClient(request);
          const body: SessionMemoryExistsResponse = {
            exists: await client.hasMemories({ aiIndexId }),
          };
          return response.ok({ body });
        } catch (error) {
          return toMemoryErrorResponse(error, response);
        }
      }
    );
};
