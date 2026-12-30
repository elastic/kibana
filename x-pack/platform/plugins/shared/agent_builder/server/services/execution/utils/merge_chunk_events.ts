/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ChatEvent,
  MessageChunkEvent,
  ModelReasoningChunkEvent,
} from '@kbn/agent-builder-common';
import { isMessageChunkEvent, isModelReasoningChunkEvent } from '@kbn/agent-builder-common';

type TextChunkEvent = MessageChunkEvent | ModelReasoningChunkEvent;

const isTextChunkEvent = (event: ChatEvent): event is TextChunkEvent =>
  isMessageChunkEvent(event) || isModelReasoningChunkEvent(event);

/**
 * Merges each run of adjacent text chunks of the same message into a single chunk event.
 */
export const mergeAdjacentChunkEvents = (events: ChatEvent[]): ChatEvent[] => {
  const merged: ChatEvent[] = [];
  for (const event of events) {
    const previous = merged[merged.length - 1];
    // A message's reasoning and answer chunks share its id, so the type is compared too.
    if (
      previous !== undefined &&
      isTextChunkEvent(previous) &&
      isTextChunkEvent(event) &&
      previous.type === event.type &&
      previous.data.message_id === event.data.message_id
    ) {
      merged[merged.length - 1] = {
        ...previous,
        data: { ...previous.data, text_chunk: previous.data.text_chunk + event.data.text_chunk },
      };
    } else {
      merged.push(event);
    }
  }
  return merged;
};
