/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@kbn/react-query';
import type { Conversation } from '@kbn/agent-builder-common';
import type { PromptResponse } from '@kbn/agent-builder-common/agents';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { useConversationContext } from '../context/conversation/conversation_context';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { queryKeys } from '../query_keys';
import { useAgentId } from './use_conversation';
import { useConnectorSelection } from './chat/use_connector_selection';
import { useAgentModel } from './agents/use_agent_model';
import { useStreamingContext, useStreamRecord } from '../context/streaming/streaming_context';

const NO_ATTACHMENTS: ConversationAttachment[] = [];

/**
 * Per-conversation scoped slice of the streaming state machine.
 *
 * Use INSIDE a conversation tree — it reads `conversationId` and `agentId` from context.
 * Components asking "am I streaming?" get an answer about their own conversation, not
 * the global app.
 *
 * Outside a conversation tree (e.g. the global sidebar), read `useStreamingContext()`
 * directly. This hook lives in `hooks/` rather than alongside the provider in
 * `context/streaming/` because it composes `useConversation` (a sibling in `hooks/`),
 * which itself reads from the streaming context — putting the hook here keeps the
 * import graph linear (`streaming_context` ← `use_conversation` ← `use_conversation_stream`)
 * and avoids the re-export-and-defer-cycle workaround the previous `useSendMessage`
 * (in `context/streaming/`) required.
 */
export const useConversationStream = () => {
  const conversationId = useConversationId();
  const agentId = useAgentId();
  const queryClient = useQueryClient();
  const { attachments, removeAttachments, browserApiTools, onSubmit } = useConversationContext();
  const { selectedConnector } = useConnectorSelection();
  const { isLocked: isModelSetByAgent } = useAgentModel(agentId);

  // An explicit connector overrides the agent's own model server-side.
  const connectorId = isModelSetByAgent ? undefined : selectedConnector;

  const {
    activeStreams,
    mutateSendMessage,
    mutateResumeRound,
    cancelStream,
    setUnsentInput,
    clearUnsentInput: clearUnsentInputOf,
  } = useStreamingContext();

  const record = useStreamRecord(conversationId);

  const myStream = conversationId ? activeStreams.get(conversationId) : undefined;
  const isMyStreamActive = Boolean(myStream);

  const isResponseLoading = isMyStreamActive;
  const isResuming = isMyStreamActive && myStream?.type === 'resume';

  const sendMessage = useCallback(
    ({
      message,
      conversationId: targetConversationId,
      onRejected,
    }: {
      message: string;
      conversationId: string;
      /** Handles a request the server rejected before running anything; see `SendMessageVars`. */
      onRejected?: (error: unknown) => boolean;
    }) => {
      if (!agentId) {
        throw new Error('agentId is required to send a message');
      }
      const conversationAttachments = queryClient.getQueryData<Conversation>(
        queryKeys.conversations.byId(targetConversationId)
      )?.attachments;
      onSubmit?.();
      mutateSendMessage({
        message,
        conversationId: targetConversationId,
        agentId,
        connectorId,
        attachments,
        conversationAttachments,
        removeAttachments,
        browserApiTools,
        ...(onRejected ? { onRejected } : {}),
      });
    },
    [
      mutateSendMessage,
      queryClient,
      agentId,
      connectorId,
      attachments,
      removeAttachments,
      browserApiTools,
      onSubmit,
    ]
  );

  const resumeRound = useCallback(
    ({
      prompts,
      promptRequestedEventId,
    }: {
      prompts: Record<string, PromptResponse>;
      promptRequestedEventId: string;
    }) => {
      if (!conversationId) {
        throw new Error('Cannot resume without a conversation id');
      }
      if (!agentId) {
        throw new Error('agentId is required to resume');
      }
      mutateResumeRound({
        prompts,
        conversationId,
        agentId,
        connectorId,
        browserApiTools,
        promptRequestedEventId,
      });
    },
    [mutateResumeRound, conversationId, agentId, connectorId, browserApiTools]
  );

  const clearUnsentInput = useCallback(() => {
    if (conversationId) {
      clearUnsentInputOf(conversationId);
    }
  }, [clearUnsentInputOf, conversationId]);

  const cancel = useCallback(() => {
    if (conversationId) {
      cancelStream(conversationId);
    }
  }, [cancelStream, conversationId]);

  return useMemo(
    () => ({
      sendMessage,
      resumeRound,
      cancel,
      isResponseLoading,
      isResuming,
      pendingMessage: record.pendingMessage,
      unsentInput: record.unsentInput,
      setUnsentInput,
      clearUnsentInput,
      // Stop needs the server to know the run: only once `execution_started` has arrived.
      canCancel: isMyStreamActive && Boolean(myStream?.started),
      isCancelling: Boolean(myStream?.cancelling),
      // What the message being answered carried. It stays in the composer until the answer ends.
      inFlightAttachments: myStream?.attachments ?? NO_ATTACHMENTS,
      // Use this when the question is "is the conversation locked from external action because
      // a mutation is in flight?" — `isResponseLoading` answers a narrower question (round-level loading
      // spinner semantics) and goes false during HITL pause.
      isStreaming: isMyStreamActive,
    }),
    [
      sendMessage,
      resumeRound,
      cancel,
      isResponseLoading,
      isResuming,
      record.pendingMessage,
      record.unsentInput,
      setUnsentInput,
      clearUnsentInput,
      isMyStreamActive,
      myStream?.started,
      myStream?.cancelling,
      myStream?.attachments,
    ]
  );
};
