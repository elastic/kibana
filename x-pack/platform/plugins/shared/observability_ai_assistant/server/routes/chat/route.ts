/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { boomify, notImplemented } from '@hapi/boom';
import { isInferenceError } from '@kbn/inference-common';
import { z, boundedString, unboundedString, lazySchema } from '@kbn/zod/v4';
import { BooleanFromString } from '@kbn/zod-helpers/v4';
import type { Observable } from 'rxjs';
import { from, map } from 'rxjs';
import { v4 } from 'uuid';
import type { Readable } from 'stream';
import type { AssistantScope } from '@kbn/ai-assistant-common';
import { last } from 'lodash';
import { aiAssistantSimulatedFunctionCalling } from '../..';
import { createFunctionResponseMessage } from '../../../common/utils/create_function_response_message';
import { flushBuffer } from '../../service/util/flush_buffer';
import { observableIntoOpenAIStream } from '../../service/util/observable_into_openai_stream';
import { observableIntoStream } from '../../service/util/observable_into_stream';
import { withAssistantSpan } from '../../service/util/with_assistant_span';
import { recallAndScore } from '../../functions/context/utils/recall_and_score';
import { createObservabilityAIAssistantServerRoute } from '../create_observability_ai_assistant_server_route';
import type { Instruction } from '../../../common/types';
import {
  assistantScopeSchema,
  functionSchema,
  messageSchema,
  publicMessageSchema,
  screenContextSchema,
} from '../runtime_types';
import type { ObservabilityAIAssistantRouteHandlerResources } from '../types';
import type {
  BufferFlushEvent,
  StreamingChatResponseEventWithoutError,
} from '../../../common/conversation_complete';
import type { ConversationCreateRequest } from '../../../common/types';

const chatCompleteBodyBase = (apiType: 'public' | 'internal') =>
  z.object({
    messages: z.array(apiType === 'public' ? publicMessageSchema : messageSchema).max(1000),
    connectorId: boundedString({ maxLength: 512 }),
    persist: BooleanFromString.default(false),
    isStream: BooleanFromString.optional(), // accept undefined in order to default to true
    conversationId: boundedString({ maxLength: 512 }).optional(),
    title: boundedString({ maxLength: 1024 }).optional(),
    disableFunctions: BooleanFromString.optional(),
    instructions: z
      .array(
        z.union([
          unboundedString({ reason: 'User instructions may be arbitrarily long' }),
          z.object({
            id: boundedString({ maxLength: 512 }),
            text: unboundedString({ reason: 'User instructions may be arbitrarily long' }),
          }),
        ])
      )
      .max(200)
      .optional(),
  });

const chatCompleteInternalSchema = lazySchema(() =>
  z.object({
    body: chatCompleteBodyBase('internal').extend({
      screenContexts: z.array(screenContextSchema).max(100),
      scopes: z.array(assistantScopeSchema).max(20),
    }),
  })
);

const chatCompletePublicSchema = lazySchema(() =>
  z.object({
    body: chatCompleteBodyBase('public').extend({
      actions: z.array(functionSchema).max(200).optional(),
    }),
  })
);

async function initializeChatRequest({
  context,
  request,
  plugins: { cloud, inference },
  params: {
    body: { connectorId, scopes },
  },
  service,
}: ObservabilityAIAssistantRouteHandlerResources & {
  params: { body: { connectorId: string; scopes: AssistantScope[] } };
}) {
  try {
    await withAssistantSpan('guard_against_invalid_connector', async () => {
      const inferenceStart = await inference.start();
      return inferenceStart.getConnectorById(connectorId, request);
    });
  } catch (error) {
    if (isInferenceError(error) && error.status) {
      throw boomify(error, { statusCode: error.status });
    }
    throw error;
  }

  const [client, cloudStart, simulateFunctionCalling] = await Promise.all([
    service.getClient({ request, scopes }),
    cloud?.start(),
    (await context.core).uiSettings.client.get<boolean>(aiAssistantSimulatedFunctionCalling),
  ]);

  if (!client) {
    throw notImplemented();
  }

  const controller = new AbortController();

  request.events.aborted$.subscribe(() => {
    controller.abort();
  });

  return {
    client,
    isCloudEnabled: Boolean(cloudStart?.isCloudEnabled),
    simulateFunctionCalling,
    signal: controller.signal,
  };
}

const chatRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/chat',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        name: boundedString({ maxLength: 256 }),
        systemMessage: unboundedString({
          reason: 'System prompt message may be arbitrarily large',
        }),
        messages: z.array(messageSchema).max(1000),
        connectorId: boundedString({ maxLength: 512 }),
        functions: z.array(functionSchema).max(200),
        scopes: z.array(assistantScopeSchema).max(20),
        functionCall: boundedString({ maxLength: 256 }).optional(),
      }),
    })
  ),
  handler: async (resources): Promise<Readable> => {
    const { params } = resources;

    const {
      body: { name, systemMessage, messages, connectorId, functions, functionCall },
    } = params;

    const { client, simulateFunctionCalling, signal, isCloudEnabled } =
      await initializeChatRequest(resources);

    const response$ = client.chat(name, {
      stream: true,
      systemMessage,
      messages,
      connectorId,
      signal,
      ...(functions.length
        ? {
            functions,
            functionCall,
          }
        : {}),
      simulateFunctionCalling,
    });

    return observableIntoStream(response$.pipe(flushBuffer(isCloudEnabled)));
  },
});

const chatRecallRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/chat/recall',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        screenDescription: unboundedString({
          reason: 'Screen description may be arbitrarily long',
        }),
        connectorId: boundedString({ maxLength: 512 }),
        scopes: z.array(assistantScopeSchema).max(20),
        messages: z.array(messageSchema).max(1000),
      }),
    })
  ),
  handler: async (resources): Promise<Readable> => {
    const { client, simulateFunctionCalling, signal, isCloudEnabled } =
      await initializeChatRequest(resources);

    const { request, plugins } = resources;

    const { connectorId, screenDescription, messages, scopes } = resources.params.body;

    const inferenceStart = await plugins.inference.start();
    const connector = await inferenceStart.getConnectorById(connectorId, request);
    const response$ = from(
      recallAndScore({
        analytics: (await resources.plugins.core.start()).analytics,
        chat: (name, params) =>
          client.chat(name, {
            ...params,
            stream: true,
            connectorId,
            simulateFunctionCalling,
            signal,
          }),
        screenDescription,
        logger: resources.logger,
        messages,
        recall: client.recall,
        signal,
        connector,
        scopes,
      })
    ).pipe(
      map(({ llmScores, suggestions, relevantDocuments }) => {
        return createFunctionResponseMessage({
          name: 'context',
          data: {
            suggestions,
            llmScores,
          },
          content: {
            relevantDocuments,
          },
        });
      })
    );

    return observableIntoStream(response$.pipe(flushBuffer(isCloudEnabled)));
  },
});

async function chatComplete(
  resources: ObservabilityAIAssistantRouteHandlerResources & {
    params: z.output<typeof chatCompleteInternalSchema>;
  }
): Promise<{
  response$: Observable<StreamingChatResponseEventWithoutError | BufferFlushEvent>;
  getConversation: () => Promise<ConversationCreateRequest>;
}> {
  const { params, service } = resources;

  const {
    body: {
      messages,
      connectorId,
      conversationId,
      title,
      persist,
      screenContexts,
      instructions: userInstructionsOrStrings,
      disableFunctions,
      scopes,
    },
  } = params;

  resources.logger.debug(`Initializing chat request with ${messages.length} messages`);

  const { client, isCloudEnabled, signal, simulateFunctionCalling } =
    await initializeChatRequest(resources);

  const functionClient = await service.getFunctionClient({
    signal,
    resources,
    client,
    screenContexts,
    scopes,
  });

  const userInstructions: Instruction[] | undefined = userInstructionsOrStrings?.map(
    (userInstructionOrString) =>
      typeof userInstructionOrString === 'string'
        ? {
            text: userInstructionOrString,
            id: v4(),
          }
        : userInstructionOrString
  );

  const { response$, getConversation } = client.complete({
    messages,
    connectorId,
    conversationId,
    title,
    persist,
    signal,
    functionClient,
    userInstructions,
    simulateFunctionCalling,
    disableFunctions,
  });

  const responseWithFlushBuffer$ = response$.pipe(flushBuffer(isCloudEnabled));
  return { response$: responseWithFlushBuffer$, getConversation };
}

const chatCompleteRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /internal/observability_ai_assistant/chat/complete',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  params: chatCompleteInternalSchema,
  handler: async (resources) => {
    const { params } = resources;
    const { response$, getConversation } = await chatComplete(resources);
    const { isStream = true, connectorId } = params.body;

    if (isStream === false) {
      const response = await getConversation();

      return {
        conversationId: response.conversation.id,
        data: last(response.messages)?.message.content,
        connectorId,
      };
    }

    return observableIntoStream(response$);
  },
});

const publicChatCompleteRoute = createObservabilityAIAssistantServerRoute({
  endpoint: 'POST /api/observability_ai_assistant/chat/complete 2023-10-31',
  security: {
    authz: {
      requiredPrivileges: ['ai_assistant'],
    },
  },
  params: chatCompletePublicSchema,
  options: {
    tags: ['observability-ai-assistant'],
  },
  handler: async (resources) => {
    const { params, logger } = resources;
    const { actions, ...bodyParams } = params.body;

    const { response$ } = await chatComplete({
      ...resources,
      params: {
        body: {
          ...bodyParams,
          scopes: ['observability'],
          screenContexts: [
            {
              actions,
            },
          ],
        },
      },
    });

    return observableIntoOpenAIStream(response$, logger);
  },
});

export const chatRoutes = {
  ...chatRoute,
  ...chatRecallRoute,
  ...chatCompleteRoute,
  ...publicChatCompleteRoute,
};
