/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatEventType, type ChatEvent } from '@kbn/agent-builder-common';
import { mergeAdjacentChunkEvents } from './merge_chunk_events';

const messageChunk = (messageId: string, text: string): ChatEvent => ({
  type: ChatEventType.messageChunk,
  data: { message_id: messageId, text_chunk: text },
});

const reasoningChunk = (messageId: string, text: string): ChatEvent => ({
  type: ChatEventType.modelReasoningChunk,
  data: { message_id: messageId, text_chunk: text },
});

const reasoning: ChatEvent = {
  type: ChatEventType.reasoning,
  data: { reasoning: 'Looking at the index', transient: true },
};

describe('mergeAdjacentChunkEvents', () => {
  it('merges the adjacent message chunks of a message into one chunk with the whole text', () => {
    expect(
      mergeAdjacentChunkEvents([
        messageChunk('m1', 'Hel'),
        messageChunk('m1', 'lo '),
        messageChunk('m1', 'world'),
      ])
    ).toEqual([{ type: 'message_chunk', data: { message_id: 'm1', text_chunk: 'Hello world' } }]);
  });

  it('merges the adjacent reasoning chunks of a message into one chunk with the whole text', () => {
    expect(
      mergeAdjacentChunkEvents([reasoningChunk('m1', 'Let me '), reasoningChunk('m1', 'think.')])
    ).toEqual([
      { type: 'model_reasoning_chunk', data: { message_id: 'm1', text_chunk: 'Let me think.' } },
    ]);
  });

  it('keeps the chunks of different messages apart', () => {
    expect(
      mergeAdjacentChunkEvents([
        messageChunk('m1', 'one'),
        messageChunk('m1', ' more'),
        messageChunk('m2', 'two'),
      ])
    ).toEqual([
      { type: 'message_chunk', data: { message_id: 'm1', text_chunk: 'one more' } },
      { type: 'message_chunk', data: { message_id: 'm2', text_chunk: 'two' } },
    ]);
  });

  it('keeps the reasoning and the answer of the same message apart', () => {
    expect(
      mergeAdjacentChunkEvents([reasoningChunk('m1', 'thinking'), messageChunk('m1', 'answer')])
    ).toEqual([
      { type: 'model_reasoning_chunk', data: { message_id: 'm1', text_chunk: 'thinking' } },
      { type: 'message_chunk', data: { message_id: 'm1', text_chunk: 'answer' } },
    ]);
  });

  it('does not merge chunks across another event, so the events keep their order', () => {
    expect(
      mergeAdjacentChunkEvents([
        messageChunk('m1', 'be'),
        messageChunk('m1', 'fore'),
        reasoning,
        messageChunk('m1', 'af'),
        messageChunk('m1', 'ter'),
      ])
    ).toEqual([
      { type: 'message_chunk', data: { message_id: 'm1', text_chunk: 'before' } },
      reasoning,
      { type: 'message_chunk', data: { message_id: 'm1', text_chunk: 'after' } },
    ]);
  });

  it('leaves the events it was given untouched', () => {
    const firstChunk = messageChunk('m1', 'Hel');
    const events = [firstChunk, messageChunk('m1', 'lo')];

    mergeAdjacentChunkEvents(events);

    expect(events).toHaveLength(2);
    expect(firstChunk).toEqual({
      type: 'message_chunk',
      data: { message_id: 'm1', text_chunk: 'Hel' },
    });
  });
});
