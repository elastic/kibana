/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { schema } from '@kbn/config-schema';
import type { ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import {
  INTERNAL_TRANSLATE_CHAT_ATTACHMENTS_URL,
  MAX_ATTACHMENT_ID_LENGTH,
} from '../../../../common/constants';
import { createCaseError } from '../../../common/error';
import type { ChatAttachmentTranslatorRegistry } from '../../../attachment_framework/chat_attachment_translator_registry';
import { DEFAULT_CASES_ROUTE_SECURITY } from '../constants';
import { createCasesRoute } from '../create_cases_route';

export interface TranslateChatAttachmentsRouteDeps {
  translatorRegistry: ChatAttachmentTranslatorRegistry;
  getSpaceId: (request: KibanaRequest) => string;
  getAgentBuilderStart: () => Promise<AgentBuilderPluginStart | undefined>;
  getScopedEsClient: (request: KibanaRequest) => Promise<ElasticsearchClient>;
  logger: Logger;
}

export const createTranslateChatAttachmentsRoute = ({
  translatorRegistry,
  getSpaceId,
  getAgentBuilderStart,
  getScopedEsClient,
  logger,
}: TranslateChatAttachmentsRouteDeps) =>
  createCasesRoute({
    method: 'post',
    path: INTERNAL_TRANSLATE_CHAT_ATTACHMENTS_URL,
    security: DEFAULT_CASES_ROUTE_SECURITY,
    params: {
      params: schema.object({
        conversation_id: schema.string({
          minLength: 1,
          maxLength: MAX_ATTACHMENT_ID_LENGTH,
        }),
      }),
    },
    routerOptions: {
      access: 'internal',
    },
    handler: async ({ request, response }) => {
      try {
        const agentBuilder = await getAgentBuilderStart();
        if (!agentBuilder) {
          throw Boom.badImplementation('Agent Builder plugin is not available');
        }

        const conversationsClient = await agentBuilder.conversations.getScopedClient({ request });
        const conversation = await conversationsClient.get(request.params.conversation_id);
        const esClient = await getScopedEsClient(request);
        const spaceId = getSpaceId(request);

        const translated = await translatorRegistry.translateConversation({
          conversation,
          request,
          spaceId,
          esClient,
          logger,
        });

        return response.ok({
          body: translated,
        });
      } catch (error) {
        if (Boom.isBoom(error)) {
          throw error;
        }
        throw createCaseError({
          message: `Failed to translate chat attachments for conversation ${request.params.conversation_id}: ${error}`,
          error,
        });
      }
    },
  });
