/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  MultiTurnDatasetConversation,
  MultiTurnExampleInput,
  Transcript,
  TranscriptTurn,
} from '@kbn/evals-common';

/** Conversation id given to the single conversation of an example that sets `input.turns`. */
export const DEFAULT_CONVERSATION_ID = 'default';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether an example input uses the multi-turn fields (`turns` or `conversations`). */
export const isMultiTurnInput = (input: unknown): input is MultiTurnExampleInput =>
  isRecord(input) && (Array.isArray(input.turns) || Array.isArray(input.conversations));

/**
 * Returns the conversations of a multi-turn example in order. `input.turns` becomes one
 * conversation with id `default`. Throws when both or neither field is set, or when a turn
 * id repeats across conversations.
 */
export const getExampleConversations = (
  input: MultiTurnExampleInput
): MultiTurnDatasetConversation[] => {
  const { turns, conversations } = input;
  if (turns && conversations) {
    throw new Error(
      'A multi-turn example sets either input.turns or input.conversations, not both'
    );
  }
  const resolved = conversations ?? (turns ? [{ id: DEFAULT_CONVERSATION_ID, turns }] : undefined);
  if (!resolved || resolved.length === 0) {
    throw new Error('A multi-turn example needs input.turns or input.conversations');
  }

  const seenTurnIds = new Set<string>();
  const seenConversationIds = new Set<string>();
  for (const conversation of resolved) {
    if (seenConversationIds.has(conversation.id)) {
      throw new Error(`Conversation id "${conversation.id}" is used more than once`);
    }
    seenConversationIds.add(conversation.id);
    for (const turn of conversation.turns) {
      if (seenTurnIds.has(turn.id)) {
        throw new Error(`Turn id "${turn.id}" is used more than once`);
      }
      seenTurnIds.add(turn.id);
    }
  }
  return resolved;
};

/** Whether a task output is a multi-turn transcript. */
export const isTranscript = (value: unknown): value is Transcript =>
  isRecord(value) &&
  Array.isArray(value.conversations) &&
  value.conversations.every(
    (conversation) =>
      isRecord(conversation) &&
      typeof conversation.id === 'string' &&
      Array.isArray(conversation.turns)
  );

/** Every turn of a transcript in the order it ran. */
export const getTranscriptTurns = (transcript: Transcript): TranscriptTurn[] =>
  transcript.conversations.flatMap(({ turns }) => turns);
