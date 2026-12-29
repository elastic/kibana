/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Readable } from 'stream';
import { loggerMock } from '@kbn/logging-mocks';
import { EventStreamCodec } from '@smithy/eventstream-codec';
import { fromUtf8, toUtf8 } from '@smithy/util-utf8';
import { getTokensFromBedrockConverseStream } from './get_token_count_from_bedrock_converse_stream';

const codec = new EventStreamCodec(toUtf8, fromUtf8);

const encodeEvent = (eventType: string, body: Record<string, unknown>): Uint8Array =>
  codec.encode({
    headers: {
      ':message-type': { type: 'string', value: 'event' },
      ':event-type': { type: 'string', value: eventType },
      ':content-type': { type: 'string', value: 'application/json' },
    },
    body: fromUtf8(JSON.stringify(body)),
  });

const createConverseStream = (usage?: Record<string, number>): Readable =>
  Readable.from([
    encodeEvent('contentBlockDelta', { contentBlockIndex: 0, delta: { text: 'Hello' } }),
    encodeEvent('messageStop', { stopReason: 'end_turn' }),
    ...(usage ? [encodeEvent('metadata', { usage, metrics: { latencyMs: 42 } })] : []),
  ]);

describe('getTokensFromBedrockConverseStream', () => {
  const logger = loggerMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the token counts reported by the metadata event', async () => {
    const tokens = await getTokensFromBedrockConverseStream(
      createConverseStream({ inputTokens: 20232, outputTokens: 74, totalTokens: 20306 }),
      logger
    );

    expect(tokens).toEqual({ prompt_tokens: 20232, completion_tokens: 74, total_tokens: 20306 });
  });

  it('includes cache write tokens in the prompt tokens', async () => {
    const tokens = await getTokensFromBedrockConverseStream(
      createConverseStream({
        inputTokens: 3,
        outputTokens: 74,
        totalTokens: 20306,
        cacheReadInputTokens: 0,
        cacheWriteInputTokens: 20229,
      }),
      logger
    );

    expect(tokens).toEqual({ prompt_tokens: 20232, completion_tokens: 74, total_tokens: 20306 });
  });

  it('includes cache read tokens in the prompt tokens', async () => {
    const tokens = await getTokensFromBedrockConverseStream(
      createConverseStream({
        inputTokens: 1,
        outputTokens: 209,
        totalTokens: 20729,
        cacheReadInputTokens: 20229,
        cacheWriteInputTokens: 290,
      }),
      logger
    );

    expect(tokens).toEqual({ prompt_tokens: 20520, completion_tokens: 209, total_tokens: 20729 });
  });

  it('returns null when the stream has no metadata event', async () => {
    const tokens = await getTokensFromBedrockConverseStream(createConverseStream(), logger);

    expect(tokens).toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      'Response from Bedrock converse API did not contain usage object',
      expect.any(String)
    );
  });
});
