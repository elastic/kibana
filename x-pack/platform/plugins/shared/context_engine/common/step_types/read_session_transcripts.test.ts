/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_SESSION_TRANSCRIPTS_BATCHES,
  readSessionTranscriptsInputSchema,
  validateTranscriptsBudget,
} from './read_session_transcripts';

const input = { ai_index_id: 'support', since: '2026-11-11T12:00:00.000Z' };

describe('readSessionTranscriptsInputSchema', () => {
  it('takes the default budget', () => {
    expect(readSessionTranscriptsInputSchema.safeParse(input).success).toBe(true);
  });

  it('rejects a budget that makes more batches than the engine runs in parallel', () => {
    const result = readSessionTranscriptsInputSchema.safeParse({
      ...input,
      max_tokens: 6_000_000,
      batch_tokens: 50_000,
    });

    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('more than 100 batches');
  });

  it('checks the default of the one given', () => {
    expect(
      readSessionTranscriptsInputSchema.safeParse({ ...input, batch_tokens: 1000 }).success
    ).toBe(false);
  });
});

describe('validateTranscriptsBudget', () => {
  it('allows exactly the most batches', () => {
    expect(
      validateTranscriptsBudget({
        maxTokens: MAX_SESSION_TRANSCRIPTS_BATCHES * 1000,
        batchTokens: 1000,
      })
    ).toBeUndefined();
  });
});
