/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, boundedString, unboundedString, lazySchema } from '@kbn/zod/v4';
import { BooleanFromString } from '@kbn/zod-helpers/v4';
import { v4 } from 'uuid';
import type { FunctionDefinition } from '../../../common/functions/types';
import { KnowledgeBaseEntryRole } from '../../../common/types';
import type { RecalledEntry } from '../../service/knowledge_base_service';
import { getSystemMessageFromInstructions } from '../../service/util/get_system_message_from_instructions';
import { createObservabilityAIAssistantServerRoute } from '../create_observability_ai_assistant_server_route';
import { assistantScopeSchema } from '../runtime_types';
import { getDatasetInfo } from '../../functions/get_dataset_info';

const getFunctionsRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/functions',
  params: lazySchema(() =>
    z.object({
      query: z.object({
        scopes: z.union([z.array(assistantScopeSchema).max(20), assistantScopeSchema]).optional(),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    functionDefinitions: FunctionDefinition[];
    systemMessage: string;
  }> => {
    const {
      service,
      request,
      params: {
        query: { scopes: inputScopes },
      },
    } = resources;

    const scopes = inputScopes ? (Array.isArray(inputScopes) ? inputScopes : [inputScopes]) : [];

    const controller = new AbortController();
    request.events.aborted$.subscribe(() => {
      controller.abort();
    });

    const client = await service.getClient({ request });

    const [functionClient, kbUserInstructions] = await Promise.all([
      service.getFunctionClient({
        signal: controller.signal,
        resources,
        client,
        screenContexts: [],
        scopes,
      }),
      // error is caught in client
      client.getKnowledgeBaseUserInstructions(),
    ]);

    const functionDefinitions = functionClient.getFunctions().map((fn) => fn.definition);

    const availableFunctionNames = functionDefinitions.map((def) => def.name);

    return {
      functionDefinitions,
      systemMessage: getSystemMessageFromInstructions({
        applicationInstructions: functionClient.getInstructions(),
        kbUserInstructions,
        apiUserInstructions: [],
        availableFunctionNames,
      }),
    };
  },
});

const functionDatasetInfoRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'GET /internal/observability_ai_assistant/functions/get_dataset_info',
  params: lazySchema(() =>
    z.object({
      query: z.object({
        index: boundedString({ maxLength: 512 }),
        connectorId: boundedString({ maxLength: 512 }),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources) => {
    const client = await resources.service.getClient({ request: resources.request });

    const {
      query: { index, connectorId },
    } = resources.params;

    const controller = new AbortController();
    resources.request.events.aborted$.subscribe(() => {
      controller.abort();
    });

    const resp = await getDatasetInfo({
      resources,
      indexPattern: index,
      signal: controller.signal,
      messages: [],
      chat: (operationName, params) => {
        return client.chat(operationName, {
          ...params,
          stream: true,
          connectorId,
        });
      },
    });

    return resp;
  },
});

const functionRecallRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/functions/recall',
  params: lazySchema(() =>
    z.object({
      body: z.object({
        queries: z
          .array(
            z.object({
              text: unboundedString({ reason: 'Recall query text may be arbitrarily long' }),
              boost: z.number().optional(),
            })
          )
          .max(100),
        categories: z
          .array(boundedString({ maxLength: 256 }))
          .max(100)
          .optional(),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (
    resources
  ): Promise<{
    entries: RecalledEntry[];
  }> => {
    const client = await resources.service.getClient({ request: resources.request });

    const {
      body: { queries, categories },
    } = resources.params;

    const entries = await client.recall({ queries, categories });
    return { entries };
  },
});

const functionSummariseRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/functions/summarize',
  params: lazySchema(() =>
    z.object({
      body: z.object({
        title: boundedString({ maxLength: 1024 }),
        text: unboundedString({
          reason: 'Knowledge base summary text may be arbitrarily long',
        }).min(1),
        public: BooleanFromString.default(false),
        labels: z.record(boundedString({ maxLength: 256 }), boundedString({ maxLength: 1024 })),
      }),
    })
  ),
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  handler: async (resources): Promise<void> => {
    const client = await resources.service.getClient({ request: resources.request });

    const { title, text, public: isPublic, labels } = resources.params.body;

    return client.addKnowledgeBaseEntry({
      entry: {
        title,
        id: v4(),
        text,
        public: isPublic,
        labels,
        role: KnowledgeBaseEntryRole.AssistantSummarization,
      },
    });
  },
});

export const functionRoutes = {
  ...getFunctionsRoute,
  ...functionRecallRoute,
  ...functionSummariseRoute,
  ...functionDatasetInfoRoute,
};
