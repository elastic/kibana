/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SessionEventInput,
  SessionEventsService,
  StoredSessionEvent,
} from '../session_events/types';
import { loadSessionTranscripts } from './load_session_transcripts';
import { batchRefsByConversation } from './transcript_batches';
import { toMemory } from './session_transcripts';

const event = (raw: SessionEventInput, at = '2026-11-16T09:00:00.000Z'): StoredSessionEvent =>
  ({
    '@timestamp': at,
    event_at: raw.event_at,
    id: raw.id,
    session_id: 'session-1',
    turn_id: raw.turn_id,
    raw,
  }) as unknown as StoredSessionEvent;

const turnEvents = (turnId: string, text: string): StoredSessionEvent[] => {
  const base = { turn_id: turnId, event_at: '2026-11-16T08:59:00.000Z' };
  return [
    event({ type: 'user', id: `${turnId}-u`, content: text, ...base }),
    event({ type: 'assistant', id: `${turnId}-a`, content: 'Noted.', ...base }),
  ];
};

describe('loadSessionTranscripts', () => {
  const getTurn = jest.fn();
  const sessionEvents = { getTurn } as unknown as SessionEventsService;
  const load = (
    turns: Array<{ session_id: string; turn_id: string; parts?: { from: number; to: number } }>,
    batchTokens = 50_000
  ) =>
    loadSessionTranscripts({
      sessionEvents,
      spaceId: 'team-a',
      aiIndexId: 'support',
      turns,
      batchTokens,
    });

  beforeEach(() => {
    getTurn.mockReset();
    getTurn.mockImplementation(async ({ turnId }) =>
      turnId === 'empty'
        ? []
        : turnEvents(turnId, turnId === 'long' ? 'word '.repeat(400) : 'hello')
    );
  });

  it('loads each turn once, in the order given, leaving out one with no events', async () => {
    const memories = await load([
      { session_id: 'session-1', turn_id: 'turn-2' },
      { session_id: 'session-1', turn_id: 'empty' },
      { session_id: 'session-1', turn_id: 'turn-1' },
    ]);

    expect(memories.map(({ id }) => id)).toEqual([
      'session:session-1/turn-2',
      'session:session-1/turn-1',
    ]);
    expect(getTurn).toHaveBeenCalledTimes(3);
    expect(getTurn).toHaveBeenCalledWith({
      space: 'team-a',
      aiIndexId: 'support',
      sessionId: 'session-1',
      turnId: 'turn-1',
      limit: 1000,
    });
  });

  it('returns the same transcripts as the read made, whole or in the parts of a long turn', async () => {
    const memory = (turnId: string) =>
      toMemory(
        { sessionId: 'session-1', turnId, endedAt: '2026-11-16T09:00:00.000Z', events: [] },
        turnId === 'long'
          ? `User: ${'word '.repeat(400)}\nAssistant: Noted.`
          : 'User: hello\nAssistant: Noted.',
        'team-a'
      );
    const rounds = [memory('turn-1'), memory('long')];
    const batchTokens = 120;
    const batches = batchRefsByConversation(rounds, batchTokens);

    expect(batches.flat().some(({ parts }) => parts !== undefined)).toBe(true);
    const loaded = await Promise.all(batches.map((batch) => load(batch, batchTokens)));

    expect(loaded.flat().map(({ id }) => id)).toEqual(
      expect.arrayContaining(['session:session-1/turn-1', 'session:session-1/long'])
    );
    const parts = loaded.flat().filter(({ id }) => id === 'session:session-1/long');
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0].content).toContain(`[Part 1 of ${parts.length} of this round]`);
    expect(new Set(parts.map(({ content }) => content)).size).toBe(parts.length);
  });
});
