/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Transcript, TranscriptTurn } from '@kbn/evals-common';

/** Largest transcript stored, measured as UTF-8 JSON. */
export const MAX_TRANSCRIPT_BYTES = 1024 * 1024;

/** Successively shorter limits for string values inside steps, such as tool results. */
const STEP_VALUE_LIMITS = [4096, 512] as const;
const MESSAGE_LIMIT = 8192;

/** The most trace ids stored for one turn, in its transcript and in its scores. */
export const MAX_TURN_TRACE_IDS = 50;

/** The most a `TranscriptTurn` accepts per field. A turn over any of them fails validation. */
const FIELD_LIMITS = {
  message: 65536,
  reply: 262144,
  steps: 500,
  traceIds: MAX_TURN_TRACE_IDS,
} as const;
/** Room for the note `shorten` adds, so a shortened value stays within its field limit. */
const TRUNCATION_NOTE_LENGTH = 64;

const measure = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

const shorten = (value: string, limit: number): string =>
  value.length <= limit
    ? value
    : `${value.slice(0, limit)}… [truncated ${value.length - limit} characters]`;

const shortenStrings = (value: unknown, limit: number): unknown => {
  if (typeof value === 'string') {
    return shorten(value, limit);
  }
  if (Array.isArray(value)) {
    return value.map((item) => shortenStrings(item, limit));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, shortenStrings(item, limit)])
    );
  }
  return value;
};

const mapTurns = (
  transcript: Transcript,
  mapTurn: (turn: TranscriptTurn) => TranscriptTurn
): Transcript => ({
  ...transcript,
  conversations: transcript.conversations.map((conversation) => ({
    ...conversation,
    turns: conversation.turns.map(mapTurn),
  })),
});

const fitField = (value: string, limit: number): string =>
  value.length <= limit ? value : shorten(value, limit - TRUNCATION_NOTE_LENGTH);

const fitTurnFields = (turn: TranscriptTurn): TranscriptTurn => {
  const { message, reply, steps, trace_ids: traceIds } = turn;
  if (
    message.length <= FIELD_LIMITS.message &&
    (reply?.length ?? 0) <= FIELD_LIMITS.reply &&
    (steps?.length ?? 0) <= FIELD_LIMITS.steps &&
    traceIds.length <= FIELD_LIMITS.traceIds
  ) {
    return turn;
  }
  return {
    ...turn,
    message: fitField(message, FIELD_LIMITS.message),
    ...(reply !== undefined ? { reply: fitField(reply, FIELD_LIMITS.reply) } : {}),
    ...(steps ? { steps: steps.slice(0, FIELD_LIMITS.steps) } : {}),
    trace_ids: traceIds.slice(0, FIELD_LIMITS.traceIds),
    truncated: true,
  };
};

const fitFields = (transcript: Transcript): Transcript => {
  const fitted = mapTurns(transcript, fitTurnFields);
  const changed = fitted.conversations.some(({ turns }, conversationIndex) =>
    turns.some((turn, index) => turn !== transcript.conversations[conversationIndex].turns[index])
  );
  return changed ? { ...fitted, truncated: true } : transcript;
};

const markIfChanged = (before: TranscriptTurn, after: TranscriptTurn): TranscriptTurn =>
  measure(after) < measure(before) ? { ...after, truncated: true } : before;

export type LimitTranscriptResult =
  | { status: 'ok'; transcript: Transcript; truncated: boolean; sizeBytes: number }
  | { status: 'too_large'; sizeBytes: number };

/**
 * Fits a transcript within the field limits of its schema and then the size limit. Large step values (tool results) are shortened
 * first, then steps are dropped, then messages and replies are shortened. Every turn that
 * lost content is marked `truncated`. Returns `too_large` when the transcript still doesn't
 * fit, such as one with a very large number of turns.
 */
export const limitTranscriptSize = (
  original: Transcript,
  maxBytes: number = MAX_TRANSCRIPT_BYTES
): LimitTranscriptResult => {
  const transcript = fitFields(original);
  const fittedSize = measure(transcript);
  if (fittedSize <= maxBytes) {
    return {
      status: 'ok',
      transcript,
      truncated: transcript.truncated ?? false,
      sizeBytes: fittedSize,
    };
  }

  const reductions: Array<(turn: TranscriptTurn) => TranscriptTurn> = [
    ...STEP_VALUE_LIMITS.map(
      (limit) => (turn: TranscriptTurn) =>
        turn.steps
          ? { ...turn, steps: shortenStrings(turn.steps, limit) as TranscriptTurn['steps'] }
          : turn
    ),
    (turn) => (turn.steps?.length ? { ...turn, steps: [] } : turn),
    (turn) => ({
      ...turn,
      message: shorten(turn.message, MESSAGE_LIMIT),
      ...(turn.reply !== undefined ? { reply: shorten(turn.reply, MESSAGE_LIMIT) } : {}),
    }),
  ];

  let current = transcript;
  for (const reduce of reductions) {
    current = mapTurns(current, (turn) => markIfChanged(turn, reduce(turn)));
    const size = measure({ ...current, truncated: true });
    if (size <= maxBytes) {
      return {
        status: 'ok',
        transcript: { ...current, truncated: true },
        truncated: true,
        sizeBytes: size,
      };
    }
  }

  return { status: 'too_large', sizeBytes: measure(current) };
};
