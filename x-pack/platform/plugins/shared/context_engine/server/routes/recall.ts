/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'node:path';
import { schema, type Type } from '@kbn/config-schema';
import type { IRouter, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { isResponseError } from '@kbn/es-errors';
import {
  DEFAULT_RECALL_TOKEN_BUDGET,
  MAX_MEMORY_ID_LENGTH,
  MAX_RECALL_QUERY_LENGTH,
  MAX_RECALL_TOKEN_BUDGET,
  MIN_RECALL_TOKEN_BUDGET,
  RECALL_AI_INDEX_PREFIX,
  type RecallIncludeEntry,
} from '@kbn/context-engine-common';
import {
  AI_INDEX_API_VERSION,
  MAX_MEMORY_USER_ID_LENGTH,
  MAX_RECALL_INCLUDE_ENTRY_LENGTH,
  MAX_RECALL_INCLUDE_ITEMS,
  MAX_RECALL_RESULTS,
  MAX_RECALL_SESSION_IDS,
  RECALL_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { validateNonBlank } from '../../common/validation';
import { AiIndexThrottledError } from '../ai_indices/errors';
import { validateRecallIncludeEntry } from '../recall/include';
import { RecallRerankEndpointNotFoundError } from '../recall/reranker';
import type { RecallClient } from '../recall_client/client';
import {
  ContextEngineDisabledError,
  MemoryDisabledError,
  MemoryForbiddenError,
} from '../session_memory_client/errors';
import { formatEsError } from '../utils/format_es_error';
import { CONTEXT_ENGINE_DOCS_NOTE } from './constants';
import { errorResponseSchema } from './schemas/ai_indices_schema';

/** `manageMemory` is declared so the API docs list it; the recall client enforces it, along with the other checks. */
const MEMORY_READ_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [apiPrivileges.readContextEngine],
    extendedPrivileges: [apiPrivileges.manageMemory],
  },
};

const recallIncludeEntrySchema = schema.boundedString({
  minLength: 1,
  maxLength: MAX_RECALL_INCLUDE_ENTRY_LENGTH,
  validate: validateRecallIncludeEntry,
}) as Type<RecallIncludeEntry>;

const recallBodySchema = schema.object({
  query: schema.boundedString({
    minLength: 1,
    maxLength: MAX_RECALL_QUERY_LENGTH,
    validate: validateNonBlank,
    meta: { description: 'The question to recall context for.' },
  }),
  user_id: schema.maybe(
    schema.boundedString({
      minLength: 1,
      maxLength: MAX_MEMORY_USER_ID_LENGTH,
      validate: validateNonBlank,
      meta: {
        description:
          "Filters results to one user's memories and user-scoped context, as a Kibana user profile UID, or `service_account:<id>` for a service account. Defaults to the caller. Naming another user requires `contextEngine:manage_memory`.",
      },
    })
  ),
  session_ids: schema.maybe(
    schema.arrayOf(
      schema.boundedString({
        minLength: 1,
        maxLength: MAX_MEMORY_ID_LENGTH,
        validate: validateNonBlank,
      }),
      {
        maxSize: MAX_RECALL_SESSION_IDS,
        meta: {
          description:
            'Narrows `session_events` and `session_memory` results to one or more sessions.',
        },
      }
    )
  ),
  include: schema.arrayOf(recallIncludeEntrySchema, {
    minSize: 1,
    maxSize: MAX_RECALL_INCLUDE_ITEMS,
    meta: {
      description:
        'The stores to search: `session_events`, `session_memory`, `ai_index:*`, or `ai_index:<ai_index_id>`.',
    },
  }),
  token_budget: schema.maybe(
    schema.number({
      min: MIN_RECALL_TOKEN_BUDGET,
      max: MAX_RECALL_TOKEN_BUDGET,
      validate: (value) => (Number.isInteger(value) ? undefined : 'must be an integer'),
      meta: {
        description: `Approximate token budget for the returned context (${MIN_RECALL_TOKEN_BUDGET} to ${MAX_RECALL_TOKEN_BUDGET}, defaults to ${DEFAULT_RECALL_TOKEN_BUDGET}). Token counts are estimates.`,
      },
    })
  ),
  format: schema.oneOf([schema.literal('yaml'), schema.literal('json')], {
    defaultValue: 'yaml',
    meta: {
      description:
        'How the recalled results are returned. `yaml` returns `{ context, took_ms }`, with the results as a YAML document in `context`. `json` returns `{ results, took_ms }`, with the results as structured objects.',
    },
  }),
});

const aiIndexRecallResultSchema = schema.object(
  {
    id: schema.string({ meta: { description: 'The result id.' } }),
    source: schema.string({
      validate: (value) =>
        value.startsWith(RECALL_AI_INDEX_PREFIX) ? undefined : 'must start with ai_index:',
      meta: { description: 'The AI index the result is from, as `ai_index:<ai_index_id>`.' },
    }),
    date: schema.maybe(schema.string({ meta: { description: 'When the document was updated.' } })),
    content: schema.string({ meta: { description: 'The recalled text.' } }),
    attributes: schema.maybe(
      schema.recordOf(schema.string(), schema.any(), {
        meta: { description: 'Other fields of the AI index document.' },
      })
    ),
  },
  {
    meta: {
      id: 'context_engine_recall_ai_index_result',
      description: 'A recalled Knowledge Indicator from an AI index.',
    },
  }
);

const sessionMemoryRecallResultSchema = schema.object(
  {
    id: schema.string({ meta: { description: 'The memory id.' } }),
    session_id: schema.string({ meta: { description: 'The session the memory belongs to.' } }),
    source: schema.oneOf([schema.literal('session_memory')], {
      meta: { description: 'Always `session_memory`.' },
    }),
    date: schema.string({
      meta: { description: 'When the memory was last revised, as an ISO 8601 timestamp.' },
    }),
    content: schema.string({ meta: { description: 'The remembered text.' } }),
    attributes: schema.maybe(
      schema.recordOf(schema.string(), schema.string(), {
        meta: { description: 'The attributes stored with the memory.' },
      })
    ),
  },
  {
    meta: {
      id: 'context_engine_recall_session_memory_result',
      description: 'A recalled session memory.',
    },
  }
);

const sessionEventRecallResultSchema = schema.object(
  {
    id: schema.string({ meta: { description: 'The event id.' } }),
    session_id: schema.string({ meta: { description: 'The session the event belongs to.' } }),
    source: schema.oneOf([schema.literal('session_events')], {
      meta: { description: 'Always `session_events`.' },
    }),
    date: schema.string({ meta: { description: 'When the agent created the event.' } }),
    role: schema.oneOf([schema.literal('user'), schema.literal('assistant')], {
      meta: { description: 'Who spoke: `user` or `assistant`.' },
    }),
    content: schema.string({ meta: { description: 'The event text.' } }),
  },
  {
    meta: {
      id: 'context_engine_recall_session_event_result',
      description: 'A recalled session event.',
    },
  }
);

const recallResultSchema = schema.oneOf([
  aiIndexRecallResultSchema,
  sessionMemoryRecallResultSchema,
  sessionEventRecallResultSchema,
]);

const recallYamlResponseSchema = schema.object(
  {
    context: schema.string({
      meta: {
        description:
          'The recalled results from all included stores formatted as a YAML document under a top-level `results` key, most relevant first.',
      },
    }),
    took_ms: schema.number({
      meta: { description: 'How long the recall took, in milliseconds.' },
    }),
  },
  {
    meta: {
      id: 'context_engine_recall_yaml_response',
      description: 'The response when `format` is `yaml`, the default.',
    },
  }
);

const recallJsonResponseSchema = schema.object(
  {
    results: schema.arrayOf(recallResultSchema, {
      maxSize: MAX_RECALL_RESULTS,
      meta: {
        description: 'The recalled results from all included stores, most relevant first.',
      },
    }),
    took_ms: schema.number({
      meta: { description: 'How long the recall took, in milliseconds.' },
    }),
  },
  {
    meta: {
      id: 'context_engine_recall_json_response',
      description: 'The response when `format` is `json`.',
    },
  }
);

const recallResponseSchema = () =>
  schema.oneOf([recallYamlResponseSchema, recallJsonResponseSchema]);

export const registerRecallRoutes = ({
  router,
  logger,
  getRecallClient,
}: {
  router: IRouter;
  logger: Logger;
  getRecallClient: (request: KibanaRequest) => Promise<RecallClient>;
}): void => {
  router.versioned
    .post({
      path: RECALL_PATH,
      security: MEMORY_READ_SECURITY,
      access: 'public',
      summary: 'Recall context',
      description: [
        'Searches the stores named in `include` for context relevant to `query`: the AI indices named by `ai_index:*` or `ai_index:<ai_index_id>` for Knowledge Indicators, `session_memory` for the memories of `user_id` (the caller when omitted) in this space, and `session_events` for the user and assistant events of that user in this space, both session stores narrowed to `session_ids` when given. Results from all included stores are ranked together, most relevant first.',
        `Whole results are packed in relevance order up to approximately \`token_budget\` (defaults to ${DEFAULT_RECALL_TOKEN_BUDGET}), counting tokens on each result as serialized in the requested \`format\`. Token counts are estimates, so the returned context may be smaller or larger than the requested budget. When any match exists, at least the top-ranked result is returned even if it exceeds \`token_budget\`.`,
        'The HTTP response is always `application/json`. By default (`format: yaml`), the body is `{ context, took_ms }`, where `context` is a YAML document that lists the results under a top-level `results` key. Set `format` to `json` to receive `{ results, took_ms }` instead.',
        'The route needs the `contextEngine:read` privilege. Without `user_id`, the route recalls for the caller, keyed by its user profile, or by `service_account:<id>` for a service account. Any other caller without a user profile gets a 403. Naming another user in `user_id` also needs `contextEngine:manage_memory`. AI indices are searched as the caller, who needs the Elasticsearch `read` privilege on their backing indices; an AI index the caller cannot read returns no results.',
        'After route authorization (`contextEngine:read`), validation, and feature-flag checks pass, requests that read `session_events` or `session_memory` write one `memory_recall` audit event, including failures such as a forbidden `user_id`.',
        'Returns 429 when Elasticsearch rejects the request because it is overloaded; retry with backoff.',
        'Returns a 400 response when the reranker inference ID setting (`contextEngine:recallRerankerInferenceId`) names an inference endpoint that does not exist.',
        'Returns a 404 response when Context Engine is turned off in this space (`contextEngine:enabled`), or when memory is turned off (`contextEngine:memoryEnabled`) and `include` names `session_events` or `session_memory`.',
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
          request: { body: recallBodySchema },
          response: {
            200: {
              body: recallResponseSchema,
              description:
                'The recalled context (`{ context, took_ms }` for `yaml`, or `{ results, took_ms }` for `json`).',
            },
            400: {
              body: errorResponseSchema,
              description:
                '`contextEngine:recallRerankerInferenceId` names an inference endpoint that does not exist.',
            },
            403: {
              body: errorResponseSchema,
              description:
                '`user_id` is missing and the caller has no user profile and is not a service account, or `user_id` names another user and the caller lacks `contextEngine:manage_memory`.',
            },
            404: {
              body: errorResponseSchema,
              description:
                'Context Engine is turned off, or memory is turned off and `include` names a session store.',
            },
            429: {
              body: errorResponseSchema,
              description:
                'Elasticsearch rejected the request because it is overloaded; retry with backoff.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/recall.yaml'),
        },
      },
      async (_ctx, request, response) => {
        const {
          query,
          user_id: userId,
          include,
          session_ids: sessionIds,
          token_budget: tokenBudget,
          format,
        } = request.body;
        try {
          const client = await getRecallClient(request);
          const body = await client.recall({
            query,
            userId,
            include,
            sessionIds,
            tokenBudget,
            format,
          });
          return response.ok({ body });
        } catch (error) {
          if (error instanceof ContextEngineDisabledError) {
            return response.notFound({ body: { message: 'Not Found' } });
          }
          if (error instanceof MemoryDisabledError) {
            return response.notFound({ body: { message: error.message } });
          }
          if (error instanceof MemoryForbiddenError) {
            return response.forbidden({ body: { message: error.message } });
          }
          if (error instanceof RecallRerankEndpointNotFoundError) {
            return response.badRequest({ body: { message: error.message } });
          }
          if (isResponseError(error) && error.statusCode === 429) {
            return response.customError({
              statusCode: 429,
              body: { message: formatEsError(error) },
            });
          }
          if (error instanceof AiIndexThrottledError) {
            return response.customError({
              statusCode: 429,
              body: { message: error.message },
            });
          }
          logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
          throw error;
        }
      }
    );
};
