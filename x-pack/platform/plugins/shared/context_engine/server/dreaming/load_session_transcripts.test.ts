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
import { batchByConversation, batchRefsByConversation } from './transcript_batches';
import { buildTurnTranscript, toMemory } from './session_transcripts';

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

  it('returns the batches the read made, whole turns or the parts of a long one, in order', async () => {
    const memory = (turnId: string) => {
      const events = turnEvents(turnId, turnId === 'long' ? 'word '.repeat(400) : 'hello');
      return toMemory(
        { sessionId: 'session-1', turnId, endedAt: '2026-11-16T09:00:00.000Z', events },
        buildTurnTranscript(events) ?? '',
        'team-a'
      );
    };
    const rounds = [memory('turn-1'), memory('long'), memory('turn-2')];
    const batchTokens = 120;
    const refs = batchRefsByConversation(rounds, batchTokens);

    expect(refs.flat().some(({ parts }) => parts !== undefined)).toBe(true);
    expect(await Promise.all(refs.map((batch) => load(batch, batchTokens)))).toEqual(
      batchByConversation(rounds, batchTokens)
    );
  });
});
