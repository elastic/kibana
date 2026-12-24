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

const markIfChanged = (before: TranscriptTurn, after: TranscriptTurn): TranscriptTurn =>
  measure(after) < measure(before) ? { ...after, truncated: true } : before;

export type LimitTranscriptResult =
  | { status: 'ok'; transcript: Transcript; truncated: boolean; sizeBytes: number }
  | { status: 'too_large'; sizeBytes: number };

/**
 * Fits a transcript within the size limit. Large step values (tool results) are shortened
 * first, then steps are dropped, then messages and replies are shortened. Every turn that
 * lost content is marked `truncated`. Returns `too_large` when the transcript still doesn't
 * fit, such as one with a very large number of turns.
 */
export const limitTranscriptSize = (
  transcript: Transcript,
  maxBytes: number = MAX_TRANSCRIPT_BYTES
): LimitTranscriptResult => {
  const originalSize = measure(transcript);
  if (originalSize <= maxBytes) {
    return {
      status: 'ok',
      transcript,
      truncated: transcript.truncated ?? false,
      sizeBytes: originalSize,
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
