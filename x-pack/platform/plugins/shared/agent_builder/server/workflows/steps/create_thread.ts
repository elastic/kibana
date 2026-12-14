/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { createBadRequestError } from '@kbn/agent-builder-common';
import {
  createThreadStepCommonDefinition,
  type CreateThreadInputSchema,
} from '../../../common/workflows/steps/create_thread';
import type { ConversationStepDeps } from '../registry';

export const createThreadStepDefinition = ({
  getConversationClient,
  getUiSettingsClient,
}: ConversationStepDeps) =>
  createServerStepDefinition({
    ...createThreadStepCommonDefinition,
    handler: async (context: StepHandlerContext<CreateThreadInputSchema>) => {
      try {
        const request = context.contextManager.getFakeRequest();

        const uiSettingsClient = await getUiSettingsClient(request);
        const isThreadsEnabled = await uiSettingsClient.get<boolean>(
          AGENT_BUILDER_THREADS_SETTING_ID
        );

        if (!isThreadsEnabled) {
          throw createBadRequestError(
            `Threads are not enabled: turn on the "${AGENT_BUILDER_THREADS_SETTING_ID}" setting to create threads`
          );
        }

        const {
          parent_conversation_id: parentConversationId,
          thread_id: threadId,
          cut_event_id: cutEventId,
          title,
        } = context.input;

        const client = await getConversationClient(request);
        const thread = await client.createThread(
          { parentConversationId, threadId, cutEventId, title },
          { source: 'workflow' }
        );

        return {
          output: { thread_id: thread.id, parent_conversation_id: parentConversationId },
        };
      } catch (error) {
        return { error };
      }
    },
  });
