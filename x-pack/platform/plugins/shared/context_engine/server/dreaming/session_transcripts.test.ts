/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dreamChangeSetSchema } from '../../common/step_types/apply_dream_changes';
import { readSessionTranscriptsInputSchema } from '../../common/step_types/read_session_transcripts';
import type {
  SessionEventInput,
  SessionEventsService,
  StoredSessionEvent,
} from '../session_events/types';
import {
  buildTurnTranscript,
  decodeAfter,
  encodeAfter,
  readSessionTranscripts,
} from './session_transcripts';

const event = (raw: SessionEventInput): StoredSessionEvent =>
  ({
    '@timestamp': '2026-11-16T09:00:00.000Z',
    event_at: raw.event_at,
    id: raw.id,
    session_id: 'session-1',
    turn_id: raw.turn_id,
    raw,
  }) as unknown as StoredSessionEvent;

const base = { turn_id: 'turn-1', event_at: '2026-11-16T08:59:00.000Z' };

interface SessionTurn {
  sessionId: string;
  turnId: string;
  endedAt: string;
  events: StoredSessionEvent[];
}

const turnOf = (
  turnId: string,
  text: string,
  endedAt = '2026-11-16T09:00:00.000Z'
): SessionTurn => ({
  sessionId: 'session-1',
  turnId,
  endedAt,
  events: [event({ type: 'user', id: `${turnId}-u`, content: text, ...base, turn_id: turnId })],
});

const answered = (turnId: string, text: string, endedAt?: string): SessionTurn => {
  const turn = turnOf(turnId, text, endedAt);
  return {
    ...turn,
    events: [
      ...turn.events,
      event({ type: 'assistant', id: `${turnId}-a`, content: 'Noted.', ...base, turn_id: turnId }),
    ],
  };
};

const position = (
  turnId: string,
  eventId: string,
  savedAt = '2026-11-16T09:00:00.000Z',
  seq = 0
) => ({
  savedAt,
  sessionId: 'session-1',
  seq,
  eventId,
  turnId,
});

describe('buildTurnTranscript', () => {
  it('renders what was said, the tools called with their results, and the answer', () => {
    const transcript = buildTurnTranscript([
      event({ type: 'user', id: 'u', content: 'Why is checkout slow?', ...base }),
      event({ type: 'reasoning', id: 'r', content: 'thinking hard', ...base }),
      event({
        type: 'assistant',
        id: 'a-1',
        tool_calls: [{ id: 'c-1', name: 'search', args: { q: 'pool limit' } }],
        ...base,
      }),
      event({
        type: 'tool',
        id: 't',
        tool_call_id: 'c-1',
        tool_name: 'search',
        result: { hits: 3 },
        status: 'successful',
        ...base,
      }),
      event({
        type: 'tool',
        id: 't-2',
        tool_call_id: 'c-2',
        tool_name: 'lookup',
        result: 'nope',
        status: 'failed',
        ...base,
      }),
      event({ type: 'meta', id: 'm', ...base }),
      event({ type: 'assistant', id: 'a-2', content: 'The pool limit.', ...base }),
    ]);

    expect(transcript).toBe(
      [
        'User: Why is checkout slow?',
        'Assistant called search: {"q":"pool limit"}',
        'Tool result (search): {"hits":3}',
        'Tool result (lookup, failed): nope',
        'Assistant: The pool limit.',
      ].join('\n')
    );
  });

  it('returns nothing for a turn nobody said anything in', () => {
    expect(
      buildTurnTranscript([
        event({ type: 'user', id: 'u', content: '  ', ...base }),
        event({ type: 'reasoning', id: 'r', content: 'x', ...base }),
      ])
    ).toBeUndefined();
    expect(buildTurnTranscript([])).toBeUndefined();
  });
});

describe('the read cursor', () => {
  it('fits a cursor and a turn reference at the largest ids in the step schemas', () => {
    const id = 'x'.repeat(256);
    const cursor = encodeAfter({ sessionId: id, seq: Number.MAX_SAFE_INTEGER, eventId: id });

    expect(
      readSessionTranscriptsInputSchema.safeParse({
        ai_index_id: 'support',
        since: '2026-11-16T00:00:00.000Z',
        after: cursor,
      }).success
    ).toBe(true);
    expect(
      dreamChangeSetSchema.safeParse({
        entities: [],
        facts: [{ ref: 'new:1', source_memory_ids: [`session:${id}/${id}`] }],
      }).success
    ).toBe(true);
  });

  it('round-trips an event, and rejects anything else', () => {
    expect(decodeAfter(encodeAfter({ sessionId: 's"1', seq: 12, eventId: 'e|1' }))).toEqual({
      sessionId: 's"1',
      seq: 12,
      eventId: 'e|1',
    });
    expect(decodeAfter('not json')).toBeUndefined();
    expect(decodeAfter('["only-one"]')).toBeUndefined();
    expect(decodeAfter('[1,2]')).toBeUndefined();
    expect(decodeAfter('["s","1","e"]')).toBeUndefined();
    expect(decodeAfter('["s",1.5,"e"]')).toBeUndefined();
    expect(decodeAfter('["s",1,"e","x"]')).toBeUndefined();
  });

  it('reads a cursor saved without a seq as the start of its session', () => {
    expect(decodeAfter('["s","e-5"]')).toEqual({ sessionId: 's', seq: -1, eventId: '' });
  });
});

describe('readSessionTranscripts', () => {
  const listEvents = jest.fn();
  const getTurn = jest.fn();
  const sessionEvents = { listEvents, getTurn } as unknown as SessionEventsService;
  const given = (
    positions: ReturnType<typeof position>[],
    turns: SessionTurn[],
    eventsOf: (turn: SessionTurn) => StoredSessionEvent[] = (turn) => turn.events
  ) => {
    listEvents.mockResolvedValue(positions);
    getTurn.mockImplementation(async ({ turnId }) => {
      const turn = turns.find((candidate) => candidate.turnId === turnId);
      return turn ? eventsOf(turn) : [];
    });
  };
  const params = {
    sessionEvents,
    spaceId: 'team-a',
    aiIndexId: 'support',
    since: '2026-11-16T00:00:00.000Z',
    until: '2026-11-16T09:55:00.000Z',
    size: 100,
  };

  beforeEach(() => {
    listEvents.mockReset();
    getTurn.mockReset();
  });

  it('reads each turn as a transcript memory visible in the space, and resumes at the end of the window', async () => {
    given(
      [position('turn-1', 'turn-1-u'), position('turn-1', 'turn-1-a')],
      [answered('turn-1', 'I always want vegetarian meals.')]
    );

    const result = await readSessionTranscripts({
      ...params,
      after: encodeAfter({ sessionId: 'session-1', seq: 0, eventId: 'e-0' }),
    });

    expect(listEvents).toHaveBeenCalledWith({
      space: 'team-a',
      aiIndexId: 'support',
      since: params.since,
      after: { sessionId: 'session-1', seq: 0, eventId: 'e-0' },
      until: params.until,
      size: 100,
    });
    expect(result).toEqual({
      memories: [
        {
          id: 'session:session-1/turn-1',
          type: 'session.turn',
          title: 'Agent conversation, turn ending 2026-11-16T08:59:00.000Z',
          content: 'User: I always want vegetarian meals.\nAssistant: Noted.',
          updated_at: '2026-11-16T09:00:00.000Z',
          occurred_at: '2026-11-16T08:59:00.000Z',
          attributes: { 'session.id': 'session-1', 'session.turn_id': 'turn-1' },
          permissions: { kibana: { privileges: [{ space: 'team-a' }] } },
        },
      ],
      resume_from: params.until,
      skipped: 0,
    });
  });

  it('falls back to when the turn was saved when no event has a usable event_at', async () => {
    given(
      [position('turn-1', 'turn-1-u')],
      [
        {
          ...turnOf('turn-1', 'I visited MoMA yesterday.'),
          events: [
            event({
              type: 'user',
              id: 'turn-1-u',
              content: 'I visited MoMA yesterday.',
              turn_id: 'turn-1',
              event_at: 'not a date',
            }),
          ],
        },
      ]
    );

    const { memories } = await readSessionTranscripts(params);

    expect(memories[0]).toEqual(
      expect.objectContaining({
        title: 'Agent conversation, turn ending 2026-11-16T09:00:00.000Z',
        updated_at: '2026-11-16T09:00:00.000Z',
      })
    );
    expect(memories[0]).not.toHaveProperty('occurred_at');
  });

  it('tells when a turn happened by its latest event_at, apart from when it was saved', async () => {
    given(
      [position('turn-1', 'turn-1-u')],
      [
        {
          ...turnOf('turn-1', 'I visited MoMA yesterday.'),
          events: [
            event({
              type: 'user',
              id: 'turn-1-u',
              content: 'I visited MoMA yesterday.',
              turn_id: 'turn-1',
              event_at: '2023-01-08T10:00:00+01:00',
            }),
            event({
              type: 'assistant',
              id: 'turn-1-a',
              content: 'Noted.',
              turn_id: 'turn-1',
              event_at: '2023-01-08T10:30:00+01:00',
            }),
          ],
        },
      ]
    );

    const { memories } = await readSessionTranscripts(params);

    expect(memories[0]).toEqual(
      expect.objectContaining({
        title: 'Agent conversation, turn ending 2023-01-08T09:30:00.000Z',
        updated_at: '2026-11-16T09:00:00.000Z',
        occurred_at: '2023-01-08T09:30:00.000Z',
      })
    );
  });

  it('counts turns nobody spoke in as skipped', async () => {
    given([position('turn-1', 'turn-1-u')], [{ ...turnOf('turn-1', ' ') }]);

    const result = await readSessionTranscripts(params);

    expect(result).toEqual({ memories: [], resume_from: params.until, skipped: 1 });
  });

  it('rejects an after it cannot decode, rather than reading past the events at since', async () => {
    await expect(readSessionTranscripts({ ...params, after: 'evt-9' })).rejects.toMatchObject({
      type: 'ValidationError',
      retryable: false,
    });
    expect(listEvents).not.toHaveBeenCalled();
  });

  it('resumes after the last event it looked at when the read was full', async () => {
    given(
      [
        position('turn-1', 'turn-1-u', '2026-11-16T09:00:00.000Z'),
        position('turn-1', 'turn-1-a', '2026-11-16T09:01:00.000Z'),
      ],
      [answered('turn-1', 'hello')]
    );

    const result = await readSessionTranscripts({ ...params, size: 2 });

    expect(result.resume_from).toBe('2026-11-16T09:01:00.000Z');
    expect(decodeAfter(result.resume_after ?? '')).toEqual({
      sessionId: 'session-1',
      seq: 0,
      eventId: 'turn-1-a',
    });
  });

  it.each([12, -1])(
    'keeps the seq of the event it stopped after in the cursor: %d',
    async (seq) => {
      given(
        [position('turn-1', 'turn-1-u', '2026-11-16T09:00:00.000Z', seq)],
        [turnOf('turn-1', 'hello')]
      );

      const result = await readSessionTranscripts({ ...params, size: 1 });

      expect(decodeAfter(result.resume_after ?? '')).toEqual({
        sessionId: 'session-1',
        seq,
        eventId: 'turn-1-u',
      });
    }
  );

  it('stops before the first event of a turn the token budget left out, and always reads one turn', async () => {
    given(
      [
        position('turn-1', 'turn-1-u', '2026-11-16T09:00:00.000Z'),
        position('turn-2', 'turn-2-u', '2026-11-16T09:02:00.000Z'),
        position('turn-1', 'turn-1-a', '2026-11-16T09:03:00.000Z'),
      ],
      [answered('turn-1', 'x'.repeat(400)), answered('turn-2', 'y'.repeat(400))]
    );

    const result = await readSessionTranscripts({ ...params, maxTokens: 1 });

    expect(result.memories.map(({ id }) => id)).toEqual(['session:session-1/turn-1']);
    expect(result.resume_from).toBe('2026-11-16T09:00:00.000Z');
    expect(decodeAfter(result.resume_after ?? '')).toEqual({
      sessionId: 'session-1',
      seq: 0,
      eventId: 'turn-1-u',
    });
  });

  const continuing = (turn: SessionTurn, at: string): SessionTurn => ({
    ...turn,
    events: [
      ...turn.events,
      { ...turn.events[0], id: `${turn.turnId}-later`, '@timestamp': at } as StoredSessionEvent,
    ],
  });
  const oneEvent = (turn: SessionTurn): SessionTurn => ({
    ...turn,
    events: turn.events.slice(0, 1),
  });

  it('leaves a turn with events past a full read for the read that lists them, and reads on past it', async () => {
    given(
      [
        position('turn-1', 'turn-1-u', '2026-11-16T09:00:00.000Z'),
        position('turn-2', 'turn-2-u', '2026-11-16T09:01:00.000Z'),
        position('turn-3', 'turn-3-u', '2026-11-16T09:02:00.000Z'),
      ],
      [
        oneEvent(answered('turn-1', 'one')),
        oneEvent(answered('turn-2', 'two')),
        continuing(oneEvent(answered('turn-3', 'three')), '2026-11-16T09:03:00.000Z'),
      ]
    );

    const result = await readSessionTranscripts({ ...params, size: 3 });

    expect(result.memories.map(({ id }) => id)).toEqual([
      'session:session-1/turn-1',
      'session:session-1/turn-2',
    ]);
    expect(result.resume_from).toBe('2026-11-16T09:02:00.000Z');
    expect(decodeAfter(result.resume_after ?? '')).toEqual({
      sessionId: 'session-1',
      seq: 0,
      eventId: 'turn-3-u',
    });
  });

  it('reads each turn once when interleaved turns are cut by a full read', async () => {
    given(
      [
        position('turn-a', 'a-1', '2026-11-16T09:00:00.000Z'),
        position('turn-b', 'b-1', '2026-11-16T09:01:00.000Z'),
        position('turn-a', 'a-2', '2026-11-16T09:02:00.000Z'),
        position('turn-b', 'b-2', '2026-11-16T09:03:00.000Z'),
      ],
      [
        answered('turn-a', 'first'),
        continuing(answered('turn-b', 'second'), '2026-11-16T09:04:00.000Z'),
      ]
    );

    const result = await readSessionTranscripts({ ...params, size: 4 });

    expect(result.memories.map(({ id }) => id)).toEqual(['session:session-1/turn-a']);
    expect(decodeAfter(result.resume_after ?? '')).toEqual({
      sessionId: 'session-1',
      seq: 0,
      eventId: 'b-2',
    });
  });

  it('stops before the first event of every turn the token budget left out, interleaved ones too', async () => {
    given(
      [
        position('turn-c', 'c-1', '2026-11-16T09:00:00.000Z'),
        position('turn-a', 'a-1', '2026-11-16T09:01:00.000Z'),
        position('turn-b', 'b-1', '2026-11-16T09:02:00.000Z'),
        position('turn-a', 'a-2', '2026-11-16T09:03:00.000Z'),
      ],
      [
        answered('turn-c', 'x'.repeat(400)),
        answered('turn-a', 'y'.repeat(400)),
        answered('turn-b', 'z'.repeat(400)),
      ]
    );

    const result = await readSessionTranscripts({ ...params, maxTokens: 250 });

    expect(result.memories.map(({ id }) => id)).toEqual(['session:session-1/turn-c']);
    expect(decodeAfter(result.resume_after ?? '')).toEqual({
      sessionId: 'session-1',
      seq: 0,
      eventId: 'c-1',
    });
  });

  it('reads each listed turn whole, up to 1000 events', async () => {
    given([position('turn-1', 'turn-1-u')], [answered('turn-1', 'hello')]);

    await readSessionTranscripts(params);

    expect(getTurn).toHaveBeenCalledTimes(1);
    expect(getTurn).toHaveBeenCalledWith({
      space: 'team-a',
      aiIndexId: 'support',
      sessionId: 'session-1',
      turnId: 'turn-1',
      limit: 1000,
    });
  });

  it('leaves a turn with events saved after the settle time for a later read', async () => {
    const turn = answered('turn-1', 'hello');
    given([position('turn-1', 'turn-1-u')], [turn], ({ events }) => [
      events[0],
      { ...events[1], '@timestamp': '2026-11-16T09:58:00.000Z' },
    ]);

    const result = await readSessionTranscripts(params);

    expect(result).toEqual({ memories: [], resume_from: params.until, skipped: 0 });
  });

  it('reads nothing, keeping the cursor, when the window is empty', async () => {
    const after = encodeAfter({ sessionId: 'session-1', seq: 0, eventId: 'e-0' });

    await expect(
      readSessionTranscripts({ ...params, since: params.until, after })
    ).resolves.toEqual({
      memories: [],
      resume_from: params.until,
      resume_after: after,
      skipped: 0,
    });
    expect(listEvents).not.toHaveBeenCalled();
  });
});
