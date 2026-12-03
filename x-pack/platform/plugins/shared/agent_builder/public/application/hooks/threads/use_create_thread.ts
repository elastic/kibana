/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationResult } from '@kbn/react-query';
import { useMutation, useQueryClient } from '@kbn/react-query';
import type {
  CreateThreadResponse,
  ListThreadsResponse,
} from '../../../../common/http_api/conversations';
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
      queryClient.setQueryData<ListThreadsResponse>(
        queryKeys.conversations.threads(parentConversationId),
        (cached) => {
          if (!cached || cached.results.some(({ id }) => id === threadId)) {
            return cached;
          }
          return {
            results: [
              ...cached.results,
              {
                id: threadId,
                title: thread.title,
                created_at: thread.created_at,
                updated_at: thread.updated_at,
                message_count: 0,
                participant_count: 0,
              },
            ],
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.list });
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
