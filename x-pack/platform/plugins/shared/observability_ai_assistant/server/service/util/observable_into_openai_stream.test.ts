/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { Subject } from 'rxjs';
import type { Readable } from 'stream';
import type { StreamingChatResponseEventWithoutError } from '../../../common/conversation_complete';
import { StreamingChatResponseEventType } from '../../../common/conversation_complete';
import { MessageRole } from '../../../common/types';
import { observableIntoOpenAIStream } from './observable_into_openai_stream';

const chunkEvent = (content: string): StreamingChatResponseEventWithoutError =>
  ({
    type: StreamingChatResponseEventType.ChatCompletionChunk,
    id: 'chunk-id',
    message: { content, role: MessageRole.Assistant },
  }) as StreamingChatResponseEventWithoutError;

const readAll = async (stream: Readable): Promise<string> => {
  let data = '';
  for await (const chunk of stream) {
    data += chunk.toString();
  }
  return data;
};

describe('observableIntoOpenAIStream', () => {
  it('writes chunks and [DONE] and ends the stream', async () => {
    const logger = loggerMock.create();
    const source = new Subject<StreamingChatResponseEventWithoutError>();
    const stream = observableIntoOpenAIStream(source, logger);

    source.next(chunkEvent('hello'));
    source.complete();

    const output = await readAll(stream);
    expect(output).toContain('"content":"hello"');
    expect(output).toContain('data: [DONE]');
  });

  it('does not throw when the stream is destroyed (client disconnect) while the source is emitting', async () => {
    const logger = loggerMock.create();
    const source = new Subject<StreamingChatResponseEventWithoutError>();
    const stream = observableIntoOpenAIStream(source, logger);
    // stands in for the HTTP layer, which handles stream errors
    stream.on('error', () => {});

    stream.destroy();

    // rxjs reports errors thrown from a subscriber's error handler asynchronously
    // (as an uncaught exception), so capture them here.
    const uncaught: unknown[] = [];
    const onUncaught = (err: unknown) => uncaught.push(err);
    process.on('uncaughtException', onUncaught);
    try {
      source.next(chunkEvent('after disconnect'));
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      process.off('uncaughtException', onUncaught);
    }

    expect(uncaught).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith('Error writing stream');
  });
});
