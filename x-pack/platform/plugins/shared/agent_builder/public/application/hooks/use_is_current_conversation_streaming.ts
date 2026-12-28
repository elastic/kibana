/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useIsMutating } from '@kbn/react-query';
import { useConversationId } from '../context/conversation/use_conversation_id';
import { mutationKeys } from '../mutation_keys';
import { useStreamingContext } from '../context/streaming/streaming_context';
import type { StreamType } from '../context/streaming/types';

/**
 * The kind of stream in flight for this conversation, or `undefined` when it is not streaming.
 * `send` is a new turn; `resume` continues a paused one after a HITL prompt.
 */
export const useCurrentConversationStreamType = (): StreamType | undefined => {
  const conversationId = useConversationId();
  const { activeStreams } = useStreamingContext();

  return conversationId ? activeStreams.get(conversationId)?.type : undefined;
};

/**
 * Returns true while this conversation is streaming
 */
export const useIsCurrentConversationStreaming = () => {
  return useCurrentConversationStreamType() !== undefined;
};

const RUN_MUTATION_KEYS: readonly string[] = [
  mutationKeys.sendMessage[0],
  mutationKeys.resumeRound[0],
  mutationKeys.attachExecution[0],
];

const isForConversation = (variables: unknown, conversationId: string): boolean =>
  typeof variables === 'object' &&
  variables !== null &&
  'conversationId' in variables &&
  variables.conversationId === conversationId;

/**
 * Returns true while a run of this conversation is open in this view, from its first request until
 * the saved conversation has been read back. Outlasts `useIsCurrentConversationStreaming`, which
 * ends before that read, so what the run saved may still be on its way.
 */
export const useIsCurrentConversationRunSettling = (): boolean => {
  const conversationId = useConversationId();
  const openRuns = useIsMutating({
    predicate: ({ options: { mutationKey }, state: { variables } }) =>
      Boolean(conversationId) &&
      RUN_MUTATION_KEYS.includes(String(mutationKey?.[0])) &&
      isForConversation(variables, conversationId ?? ''),
  });

  return openRuns > 0;
};
