/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readServerSentEvents } from './sse';

const toStream = async function* (chunks: string[]) {
  const encoder = new TextEncoder();
  for (const chunk of chunks) {
    yield encoder.encode(chunk);
  }
};

const collect = async (chunks: string[]) => {
  const events = [];
  for await (const event of readServerSentEvents(toStream(chunks))) {
    events.push(event);
  }
  return events;
};

describe('readServerSentEvents', () => {
  it('parses events split across chunks and skips comments', async () => {
    expect(
      await collect([
        ': keep-alive\n\nevent: round_started\nda',
        'ta: {"data":{"round_id":"r1"}}\n\n',
        'event: round_complete\ndata: {"data":{}}\n\n',
      ])
    ).toEqual([
      { event: 'round_started', data: { data: { round_id: 'r1' } } },
      { event: 'round_complete', data: { data: {} } },
    ]);
  });

  it('keeps non-JSON data as text and reads a final event without a blank line', async () => {
    expect(
      await collect(['data: hello\r\n\r\nevent: error\ndata: {"error":{"message":"x"}}'])
    ).toEqual([
      { event: 'message', data: 'hello' },
      { event: 'error', data: { error: { message: 'x' } } },
    ]);
  });
});
