/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseMutationResult } from '@kbn/react-query';
import { useMutation, useQueryClient } from '@kbn/react-query';
import type { CreateThreadResponse } from '../../../common/http_api/conversations';
import { useConversationContext } from '../context/conversation/conversation_context';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { mutationKeys } from '../mutation_keys';
import { queryKeys } from '../query_keys';
import { appPaths } from '../utils/app_paths';
import { useAgentBuilderServices } from './use_agent_builder_service';
import { useConversationStream } from './use_conversation_stream';
import { useNavigation } from './use_navigation';

export interface CreateThreadVars {
  /** Sent as the thread's first message once the thread exists. Blank text starts an empty thread. */
  readonly highlightText?: string;
  /** The parent event the thread starts at. Without it, the server cuts at the end of the parent. */
  readonly cutEventId?: string;
  /**
   * Whether the attachments staged in the composer go with the first message. Only set this when
   * the thread is started from the composer. Has no effect on an empty thread, since no message is
   * sent. Defaults to false.
   */
  readonly includeComposerAttachments?: boolean;
}

/**
 * Starts a thread of the current conversation, the way a new conversation is started: the thread
 * is created on the server first, then the first message is sent on it and the user is moved to it.
 *
 * @returns The mutation. Errors are left to the caller.
 */
export const useCreateThread = (): UseMutationResult<
  CreateThreadResponse,
  unknown,
  CreateThreadVars
> => {
  const parentId = useConversationId();
  const { isEmbeddedContext, setConversationId } = useConversationContext();
  const { navigateToAgentBuilderUrl } = useNavigation();
  const { conversationsService } = useAgentBuilderServices();
  const { sendMessage } = useConversationStream();
  const queryClient = useQueryClient();

  return useMutation<CreateThreadResponse, unknown, CreateThreadVars>({
    mutationKey: mutationKeys.createThread(parentId),
    mutationFn: ({ cutEventId }) => {
      if (!parentId) {
        return Promise.reject(new Error('Cannot create a thread without a conversation id'));
      }
      return conversationsService.createThread({ parentId, cutEventId });
    },
    onSuccess: (thread, { highlightText, includeComposerAttachments = false }) => {
      const { id: threadId, agent_id: agentId } = thread;
      queryClient.setQueryData(queryKeys.conversations.byId(threadId), thread);

      const message = highlightText?.trim();
      if (message) {
        sendMessage({ message, conversationId: threadId, includeComposerAttachments });
      }

      if (isEmbeddedContext) {
        setConversationId?.(threadId);
        return;
      }
      navigateToAgentBuilderUrl(
        appPaths.agent.conversations.byId({ agentId, conversationId: threadId })
      );
    },
    // A failed request may still have created the thread (e.g. the response was lost), in which
    // case the parent already has its `thread_created` event and refreshing it shows the thread.
    onSettled: () => {
      if (!parentId) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.list });
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations.byId(parentId) });
    },
  });
};
