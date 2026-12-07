/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_DREAMING_STEP_MEMORIES } from '../../common/dreaming';
import type { DreamingMemory } from '../../common/step_types/dreaming_memory';
import type { SessionTurnRef } from '../../common/step_types/load_session_transcripts';

const CHARS_PER_TOKEN = 4;

/**
 * Estimates the tokens a transcript takes in the model prompt, which carries it as JSON: characters
 * count as they are escaped there, a quarter token each, and a non-ASCII character counts as a
 * whole token, as scripts such as CJK and emoji tokenize far denser than English text.
 */
export const estimateTokens = (round: Pick<DreamingMemory, 'title' | 'content'>) =>
  Math.ceil(estimateExactTokens(round));

const estimateExactTokens = ({ title, content }: Pick<DreamingMemory, 'title' | 'content'>) => {
  const escaped = JSON.stringify(title + content);
  let ascii = 0;
  let wide = 0;
  for (let i = 1; i < escaped.length - 1; i++) {
    if (escaped.charCodeAt(i) < 128) {
      ascii++;
    } else {
      wide++;
    }
  }
  return ascii / CHARS_PER_TOKEN + wide;
};

const groupInOrder = <T>(items: T[], keyOf: (item: T) => string): T[][] => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()];
};

const PART_OPENING_CHARS = 300;
const PART_HEADER_CHARS = 64;

/**
 * Splits a round's transcript into parts that each fit `batchTokens` and keep the round's id.
 * Parts after the first open with how the round began.
 */
export const splitRound = (round: DreamingMemory, batchTokens: number): DreamingMemory[] => {
  if (estimateTokens(round) <= batchTokens) {
    return [round];
  }
  const charsPerToken = Math.min(
    CHARS_PER_TOKEN,
    (round.title.length + round.content.length) / estimateExactTokens(round)
  );
  const budget = Math.floor(batchTokens * charsPerToken) - round.title.length;
  const lines = round.content.split('\n');
  const opening = lines[0].slice(0, Math.min(PART_OPENING_CHARS, Math.floor(budget / 4)));
  const partChars = Math.max(1, budget - opening.length - PART_HEADER_CHARS);

  const parts: string[][] = [];
  let part: string[] = [];
  let size = 0;
  const add = (piece: string) => {
    if (part.length > 0 && size + piece.length + 1 > partChars) {
      parts.push(part);
      part = [];
      size = 0;
    }
    part.push(piece);
    size += piece.length + 1;
  };
  for (const line of lines) {
    if (line.length <= partChars) {
      add(line);
      continue;
    }
    for (let start = 0; start < line.length; start += partChars) {
      add(line.slice(start, start + partChars));
    }
  }
  parts.push(part);

  return parts.map((partLines, index) => ({
    ...round,
    content: [
      `[Part ${index + 1} of ${parts.length} of this round${
        index > 0 ? `, which began: ${opening}` : ''
      }]`,
      ...partLines,
    ].join('\n'),
  }));
};

const conversationOf = (round: DreamingMemory): string => {
  const conversationId = round.attributes?.['session.id'];
  return typeof conversationId === 'string' ? conversationId : round.id;
};

interface RoundPart {
  memory: DreamingMemory;
  /** Which part of its round this is, from 0, and how many parts the round has. */
  index: number;
  of: number;
}

const packBatches = (rounds: DreamingMemory[], batchTokens: number): RoundPart[][] => {
  const batches: RoundPart[][] = [];
  for (const audience of groupInOrder(rounds, ({ permissions }) => JSON.stringify(permissions))) {
    let batch: RoundPart[] = [];
    let tokens = 0;
    const flush = () => {
      if (batch.length > 0) {
        batches.push(batch);
      }
      batch = [];
      tokens = 0;
    };
    for (const conversationRounds of groupInOrder(audience, conversationOf)) {
      const conversation = conversationRounds.flatMap((round) =>
        splitRound(round, batchTokens).map((memory, index, parts) => ({
          memory,
          index,
          of: parts.length,
        }))
      );
      const conversationTokens = conversation.reduce(
        (sum, { memory }) => sum + estimateTokens(memory),
        0
      );
      if (
        tokens + conversationTokens <= batchTokens &&
        batch.length + conversation.length <= MAX_DREAMING_STEP_MEMORIES
      ) {
        batch.push(...conversation);
        tokens += conversationTokens;
        continue;
      }
      flush();
      for (const part of conversation) {
        const roundTokens = estimateTokens(part.memory);
        if (
          batch.length > 0 &&
          (tokens + roundTokens > batchTokens || batch.length >= MAX_DREAMING_STEP_MEMORIES)
        ) {
          flush();
        }
        batch.push(part);
        tokens += roundTokens;
      }
    }
    flush();
  }
  return batches;
};

/**
 * Batches rounds that share permissions for the dreaming model, packing whole conversations in
 * order up to `batchTokens` and `MAX_DREAMING_STEP_MEMORIES` rounds, and splitting larger ones
 * between rounds or into parts.
 */
export const batchByConversation = (
  rounds: DreamingMemory[],
  batchTokens: number
): DreamingMemory[][] =>
  packBatches(rounds, batchTokens).map((batch) => batch.map(({ memory }) => memory));

const refOf = (
  { memory, index, of }: RoundPart,
  parts?: SessionTurnRef['parts']
): SessionTurnRef => ({
  session_id: String(memory.attributes?.['session.id']),
  turn_id: String(memory.attributes?.['session.turn_id']),
  ...(of > 1 && { parts: parts ?? { from: index, to: index + 1 } }),
});

/**
 * The batches of {@link batchByConversation} as references to their turns, which a batch loads
 * with `loadSessionTranscripts`. The parts of a long turn that one batch holds are one reference.
 */
export const batchRefsByConversation = (
  rounds: DreamingMemory[],
  batchTokens: number
): SessionTurnRef[][] =>
  packBatches(rounds, batchTokens).map((batch) => {
    const refs: SessionTurnRef[] = [];
    for (const part of batch) {
      const last = refs[refs.length - 1];
      if (
        last?.parts &&
        last.session_id === String(part.memory.attributes?.['session.id']) &&
        last.turn_id === String(part.memory.attributes?.['session.turn_id'])
      ) {
        last.parts = { from: last.parts.from, to: part.index + 1 };
      } else {
        refs.push(refOf(part));
      }
    }
    return refs;
  });
