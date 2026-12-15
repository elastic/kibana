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

/** Most turns one example runs across all its conversations, matching the evaluation subject. */
export const MAX_EXAMPLE_TURNS = 200;

/**
 * Returns the conversations of a multi-turn example in order. `input.turns` becomes one
 * conversation with id `default`. Throws when both or neither field is set, when a
 * conversation has no turns, when a turn id repeats across conversations, or when the
 * example has more than {@link MAX_EXAMPLE_TURNS} turns in total.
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
    if (conversation.turns.length === 0) {
      throw new Error(`Conversation "${conversation.id}" has no turns`);
    }
    for (const turn of conversation.turns) {
      if (seenTurnIds.has(turn.id)) {
        throw new Error(`Turn id "${turn.id}" is used more than once`);
      }
      seenTurnIds.add(turn.id);
    }
  }
  if (seenTurnIds.size > MAX_EXAMPLE_TURNS) {
    throw new Error(
      `A multi-turn example has ${seenTurnIds.size} turns, more than the ${MAX_EXAMPLE_TURNS} allowed`
    );
  }
  return resolved;
};

/**
 * Whether a task output is a multi-turn transcript: a `conversations` array of `{ id, turns }`
 * that is non-empty, or empty with a recorded `failure` (a run that failed during setup).
 */
export const isTranscript = (value: unknown): value is Transcript =>
  isRecord(value) &&
  Array.isArray(value.conversations) &&
  (value.conversations.length > 0 || isRecord(value.failure)) &&
  value.conversations.every(
    (conversation) =>
      isRecord(conversation) &&
      typeof conversation.id === 'string' &&
      Array.isArray(conversation.turns)
  );

/** Every turn of a transcript in the order it ran. */
export const getTranscriptTurns = (transcript: Transcript): TranscriptTurn[] =>
  transcript.conversations.flatMap(({ turns }) => turns);
