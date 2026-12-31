/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Transcript, type TranscriptTurn } from '@kbn/evals-common';
import { limitTranscriptSize } from './limit_transcript_size';

const buildTurn = (id: string, overrides: Partial<TranscriptTurn> = {}): TranscriptTurn => ({
  id,
  index: 0,
  conversation_id: 'default',
  message: 'question',
  reply: 'answer',
  trace_ids: [],
  status: 'completed',
  ...overrides,
});

const buildTranscript = (turns: TranscriptTurn[]): Transcript => ({
  conversations: [{ id: 'default', turns }],
});

const getTurns = (transcript: Transcript) => transcript.conversations[0].turns;

describe('limitTranscriptSize', () => {
  it('returns small transcripts unchanged', () => {
    const transcript = buildTranscript([buildTurn('t1')]);
    const result = limitTranscriptSize(transcript, 10_000);
    expect(result).toMatchObject({ status: 'ok', transcript, truncated: false });
  });

  it('keeps the mark of a small transcript that was truncated before it was sent', () => {
    const transcript = { ...buildTranscript([buildTurn('t1')]), truncated: true };
    const result = limitTranscriptSize(transcript, 10_000);
    expect(result).toMatchObject({ status: 'ok', transcript, truncated: true });
  });

  it('fits the fields of a small transcript to the limits of its schema', () => {
    const transcript = buildTranscript([
      buildTurn('t1', {
        message: 'm'.repeat(70_000),
        reply: 'r'.repeat(300_000),
        steps: Array.from({ length: 501 }, () => ({ type: 'reasoning' })),
        trace_ids: Array.from({ length: 51 }, (_, index) => `trace-${index}`),
      }),
      buildTurn('t2'),
    ]);
    expect(Transcript.safeParse(transcript).success).toBe(false);

    const result = limitTranscriptSize(transcript);

    if (result.status !== 'ok') throw new Error('expected the transcript to fit');
    expect(Transcript.safeParse(result.transcript).success).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.transcript.truncated).toBe(true);
    const [first, second] = getTurns(result.transcript);
    expect(first.truncated).toBe(true);
    expect(first.steps).toHaveLength(500);
    expect(second).toEqual(buildTurn('t2'));
  });

  it('shortens large tool results first and marks the turns that changed', () => {
    const transcript = buildTranscript([
      buildTurn('t1', { steps: [{ type: 'tool_call', result: 'x'.repeat(20_000) }] }),
      buildTurn('t2', { steps: [{ type: 'tool_call', result: 'small' }] }),
    ]);

    const result = limitTranscriptSize(transcript, 10_000);

    if (result.status !== 'ok') throw new Error('expected the transcript to fit');
    const [first, second] = getTurns(result.transcript);
    expect(result.truncated).toBe(true);
    expect(result.transcript.truncated).toBe(true);
    expect(first.truncated).toBe(true);
    expect(String(first.steps?.[0].result)).toMatch(/\[truncated \d+ characters]$/);
    expect(first.reply).toBe('answer');
    expect(second.truncated).toBeUndefined();
    expect(second.steps).toEqual([{ type: 'tool_call', result: 'small' }]);
    expect(result.sizeBytes).toBeLessThanOrEqual(10_000);
  });

  it('drops steps when shortening their values is not enough', () => {
    const steps = Array.from({ length: 200 }, (_, index) => ({ type: 'tool_call', id: index }));
    const transcript = buildTranscript([buildTurn('t1', { steps })]);

    const result = limitTranscriptSize(transcript, 2_000);

    if (result.status !== 'ok') throw new Error('expected the transcript to fit');
    expect(getTurns(result.transcript)[0]).toMatchObject({ steps: [], truncated: true });
  });

  it('shortens messages and replies as a last step', () => {
    const transcript = buildTranscript([buildTurn('t1', { reply: 'y'.repeat(50_000) })]);

    const result = limitTranscriptSize(transcript, 20_000);

    if (result.status !== 'ok') throw new Error('expected the transcript to fit');
    expect(getTurns(result.transcript)[0].reply?.length).toBeLessThan(10_000);
  });

  it('reports transcripts that still do not fit', () => {
    const turns = Array.from({ length: 500 }, (_, index) => buildTurn(`t${index}`));
    expect(limitTranscriptSize(buildTranscript(turns), 1_000)).toMatchObject({
      status: 'too_large',
    });
  });
});
