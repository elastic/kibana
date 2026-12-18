/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import {
  DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
  DEFAULT_TRANSCRIPTS_READ_TOKENS,
  toDreamingMemoryReference,
  type DreamingMemory,
} from '../../common/step_types/dreaming_memory';
import { dreamingMemoriesSchema } from '../../common/step_types/apply_dream_changes';
import { toMemory } from './session_transcripts';
import { batchByConversation, batchRefsByConversation, estimateTokens } from './transcript_batches';

const MAX_STEP_SIZE_BYTES = 10 * 1024 * 1024;
const CHARS_PER_TOKEN = 4;
/** The `size` the managed transcript dreaming workflow reads with: at most one turn per event. */
const WORKFLOW_READ_SIZE = 1000;
const SESSIONS = 40;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8');

const turnsOf = (count: number, turnTokens: number): DreamingMemory[] => {
  const sessions = Array.from({ length: SESSIONS }, () => randomUUID());
  return Array.from({ length: count }, (_, index) =>
    toMemory(
      {
        sessionId: sessions[index % SESSIONS],
        turnId: randomUUID(),
        endedAt: '2026-11-12T08:00:00.000Z',
        events: [],
      },
      'a'.repeat(turnTokens * CHARS_PER_TOKEN),
      'default'
    )
  );
};

/**
 * The size of what the transcript dreaming workflow persists per step on synthetic turns of the
 * managed workflow's caps: the references `context-engine.readSessionTranscripts` returns, and the
 * transcripts of one batch that `context-engine.loadSessionTranscripts` returns.
 */
describe('session transcripts read output size', () => {
  const turns = turnsOf(DEFAULT_TRANSCRIPTS_READ_TOKENS / 2_000, 2_000);
  const batches = batchByConversation(turns, DEFAULT_TRANSCRIPTS_BATCH_TOKENS);
  const refs = batchRefsByConversation(turns, DEFAULT_TRANSCRIPTS_BATCH_TOKENS);

  it('reads the managed workflow cap as 600k estimated tokens in 14 batches of at most 50k', () => {
    expect(turns.reduce((sum, turn) => sum + estimateTokens(turn), 0)).toBeGreaterThanOrEqual(
      DEFAULT_TRANSCRIPTS_READ_TOKENS
    );
    expect(refs).toHaveLength(14);
    expect(batches).toHaveLength(14);
  });

  it('returns the whole read as references, under 2% of the transcripts they stand for', () => {
    const output = {
      turns: turns.length,
      batches: refs,
      resume_from: '2026-11-12T08:00:00.000Z',
    };

    expect(bytes(output) / bytes(turns)).toBeLessThan(0.02);
    expect(bytes(output)).toBeLessThan(40 * 1024);
  });

  it('keeps the references of a read of the most turns the workflow reads under 110 KiB', () => {
    const many = turnsOf(WORKFLOW_READ_SIZE, 10);
    const output = {
      turns: many.length,
      batches: batchRefsByConversation(many, 50_000),
    };

    expect(bytes(output)).toBeLessThan(110 * 1024);
  });

  it('loads a batch of at most 200 KiB, a twentieth of the step size limit', () => {
    const sizes = batches.map((batch) => bytes(batch));

    expect(Math.max(...sizes)).toBeLessThan(200 * 1024);
    expect(Math.max(...sizes)).toBeLessThan(MAX_STEP_SIZE_BYTES / 20);
  });

  it('hands applyDreamChanges the references of a batch, under 3% of its transcripts', () => {
    const batch = batches[0];
    const memoryRefs = batch.map(toDreamingMemoryReference);

    expect(dreamingMemoriesSchema.safeParse(memoryRefs).success).toBe(true);
    expect(bytes(memoryRefs) / bytes(batch)).toBeLessThan(0.03);
  });
});
