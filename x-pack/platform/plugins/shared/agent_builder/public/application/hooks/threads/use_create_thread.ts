/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationResult } from '@kbn/react-query';
import { useMutation, useQueryClient } from '@kbn/react-query';
import type { Conversation, ThreadCreatedEvent } from '@kbn/agent-builder-common';
import {
  TimelineEventType,
  canStartThreadAt,
  isThreadCreatedEvent,
  isThreadStartedEvent,
} from '@kbn/agent-builder-common';
import type { CreateThreadResponse } from '../../../../common/http_api/conversations';
import { useConversationContext } from '../../context/conversation/conversation_context';
import { mutationKeys } from '../../mutation_keys';
import { queryKeys } from '../../query_keys';
import { appPaths } from '../../utils/app_paths';
import { useAgentBuilderServices } from '../use_agent_builder_service';
import { useConversationStream } from '../use_conversation_stream';
import { useNavigation } from '../use_navigation';

export interface CreateThreadVars {
  readonly message?: string;
  readonly cutEventId?: string;
}

/**
 * The cached parent with the `thread_created` event the server just wrote, so the thread can show
 * the message it was started at before the parent is read again.
 */
const withThreadCreated = (
  parent: Conversation | undefined,
  thread: CreateThreadResponse,
  cutEventId?: string
): Conversation | undefined => {
  const parentEvents = parent?.events ?? [];
  const threadStarted = thread.events?.find(isThreadStartedEvent);
  const isRecorded = parentEvents.some(
    (event) => isThreadCreatedEvent(event) && event.data.conversation_id === thread.id
  );

  if (!parent || !threadStarted || isRecorded) {
    return parent;
  }

  const resolvedCutEventId = cutEventId ?? parentEvents.findLast(canStartThreadAt)?.id;
  const { created_at: createdAt, actor } = threadStarted;

  const threadCreated: ThreadCreatedEvent = {
    id: `thread_created::${thread.id}`,
    type: TimelineEventType.threadCreated,
    created_at: createdAt,
    actor,
    data: {
      conversation_id: thread.id,
      ...(resolvedCutEventId ? { cut_event_id: resolvedCutEventId } : {}),
    },
  };

  return { ...parent, events: [...parentEvents, threadCreated] };
};

export const useCreateThread = (): UseMutationResult<
  CreateThreadResponse,
  unknown,
  CreateThreadVars
> => {
  const {
    isEmbeddedContext,
    setConversationId,
    conversationId: parentConversationId,
  } = useConversationContext();
  const { navigateToAgentBuilderUrl } = useNavigation();
  const { conversationsService } = useAgentBuilderServices();
  const { sendMessage } = useConversationStream();
  const queryClient = useQueryClient();

  return useMutation<CreateThreadResponse, unknown, CreateThreadVars>({
    mutationKey: mutationKeys.createThread(parentConversationId),
    mutationFn: async ({ cutEventId, message }) => {
      if (!parentConversationId) {
        throw new Error('Cannot create a thread without a conversation id');
      }

      const thread = await conversationsService.createThread({
        parentConversationId,
        cutEventId,
      });
      const { id: threadId, agent_id: agentId } = thread;
      queryClient.setQueryData(queryKeys.conversations.byId(threadId), thread);
      queryClient.setQueryData<Conversation | undefined>(
        queryKeys.conversations.byId(parentConversationId),
        (cachedParent) => withThreadCreated(cachedParent, thread, cutEventId)
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.lists });
      queryClient.invalidateQueries({
        queryKey: queryKeys.conversations.byId(parentConversationId),
      });
      queryClient.invalidateQueries({
        queryKey: queryKeys.conversations.threads(parentConversationId),
      });

      const trimmedMessage = message?.trim();
      if (trimmedMessage) {
        sendMessage({
          message: trimmedMessage,
          conversationId: threadId,
        });
      }

      if (isEmbeddedContext) {
        setConversationId?.(threadId);
      } else {
        navigateToAgentBuilderUrl(
          appPaths.agent.conversations.byId({ agentId, conversationId: threadId })
        );
      }

      return thread;
    },
  });
};
