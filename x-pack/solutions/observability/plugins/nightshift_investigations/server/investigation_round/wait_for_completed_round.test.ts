/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ConversationRoundStatus } from '@kbn/agent-builder-common';
import { waitForCompletedRound } from './round_loader';

const { completed, awaitingPrompt } = ConversationRoundStatus;

const run = async (reads: Array<ConversationRoundStatus | 'missing' | 'unreadable'>) => {
  const get = jest.fn(async () => {
    const next = reads.shift() ?? reads[0] ?? 'missing';
    if (next === 'unreadable') {
      throw Object.assign(new Error('not found'), {
        meta: { statusCode: 404 },
        code: 'conversationNotFound',
      });
    }
    return {
      rounds:
        next === 'missing'
          ? []
          : [{ id: 'round-1', started_at: '2026-01-01T00:00:00Z', status: next, steps: [] }],
    };
  });
  const promise = waitForCompletedRound({
    agentBuilder: { conversations: { getScopedClient: async () => ({ get }) } } as never,
    request: httpServerMock.createKibanaRequest(),
    conversationId: 'inv-1',
    roundId: 'round-1',
    logger: loggerMock.create(),
  });
  await jest.advanceTimersByTimeAsync(60_000);
  return { stored: await promise, reads: get.mock.calls.length };
};

describe('waitForCompletedRound', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    ['is stored as completed at once', [completed], true, 1],
    ['is saved as completed on a later read', ['missing', awaitingPrompt, completed], true, 3],
    [
      'is only ever stored as paused (a resumed round, not yet replaced)',
      [awaitingPrompt],
      false,
      6,
    ],
    ['is never saved', ['missing'], false, 6],
  ] as const)('a round that %s', async (_case, reads, expected, readCount) => {
    const { stored, reads: count } = await run([...reads]);

    expect(stored).toBe(expected);
    expect(count).toBe(readCount);
  });
});
