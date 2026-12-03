/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_DREAMING_STEP_MEMORIES } from '../../common/dreaming';
import type { DreamingMemory } from '../../common/step_types/dreaming_memory';
import {
  batchByConversation,
  batchRefsByConversation,
  estimateTokens,
  splitRound,
} from './transcript_batches';

const round = (
  id: string,
  conversation: string | undefined,
  tokens: number,
  space = 'default'
): DreamingMemory => ({
  id,
  type: 'session.turn',
  title: '',
  content: 'x'.repeat(tokens * 4),
  updated_at: '2026-11-12T08:00:00.000Z',
  attributes: { ...(conversation && { 'session.id': conversation }) },
  permissions: { kibana: { privileges: [{ space }] } },
});

const ids = (batches: DreamingMemory[][]) => batches.map((batch) => batch.map(({ id }) => id));

describe('batchByConversation', () => {
  it('estimates a round at 4 characters a token', () => {
    expect(estimateTokens({ title: 'abcd', content: 'efgh1' })).toBe(3);
  });

  it('counts the escapes of the JSON the model reads, and a non-ASCII character as a whole token', () => {
    expect(estimateTokens({ title: '', content: '\n\n\n\n' })).toBe(2);
    expect(estimateTokens({ title: '', content: '日本語日本語' })).toBe(6);
  });

  it("keeps each conversation's rounds together and in order, however the read interleaved them", () => {
    const rounds = [
      round('a1', 'a', 10),
      round('b1', 'b', 10),
      round('a2', 'a', 10),
      round('c1', 'c', 10),
      round('b2', 'b', 10),
    ];

    expect(ids(batchByConversation(rounds, 1000))).toEqual([['a1', 'a2', 'b1', 'b2', 'c1']]);
  });

  it('packs whole conversations up to the budget, starting a batch when the next does not fit', () => {
    const rounds = [
      round('a1', 'a', 30),
      round('a2', 'a', 30),
      round('b1', 'b', 30),
      round('c1', 'c', 30),
      round('c2', 'c', 20),
    ];

    expect(ids(batchByConversation(rounds, 100))).toEqual([
      ['a1', 'a2', 'b1'],
      ['c1', 'c2'],
    ]);
  });

  it('caps a batch at the memories one dreaming step takes, however few tokens its rounds hold', () => {
    const long = Array.from({ length: MAX_DREAMING_STEP_MEMORIES + 50 }, (_, index) =>
      round(`a${index}`, 'a', 1)
    );
    const twoConversations = Array.from({ length: 300 }, (_, index) =>
      round(`b${index}`, `b${index % 2}`, 1)
    );

    expect(batchByConversation(long, 1_000_000).map((batch) => batch.length)).toEqual([
      MAX_DREAMING_STEP_MEMORIES,
      50,
    ]);
    expect(batchByConversation(twoConversations, 1_000_000).map((batch) => batch.length)).toEqual([
      150, 150,
    ]);
  });

  it('splits a conversation larger than the budget between its rounds, and a round larger than it into parts', () => {
    const rounds = [
      round('a1', 'a', 60),
      round('a2', 'a', 60),
      round('a3', 'a', 30),
      {
        ...round('b1', 'b', 0),
        content: Array.from({ length: 10 }, (_, i) => `${i}`.repeat(150)).join('\n'),
      },
      round('c1', 'c', 10),
    ];
    const batches = batchByConversation(rounds, 100);

    const batchIds = ids(batches);

    const parts = batchIds.flat().filter((id) => id === 'b1').length;

    expect(batchIds.slice(0, 2)).toEqual([['a1'], ['a2', 'a3']]);
    expect(parts).toBeGreaterThan(1);
    expect(batchIds.flat()).toEqual(['a1', 'a2', 'a3', ...Array(parts).fill('b1'), 'c1']);
    expect(batches.flat().every((part) => estimateTokens(part) <= 100)).toBe(true);
  });

  it('splits a long round between lines, each part saying which it is and how the round began', () => {
    const lines = [
      'User: order a laptop',
      ...Array.from({ length: 30 }, (_, i) => `Tool result: page ${i} ${'x'.repeat(40)}`),
      'Assistant: done',
    ];
    const long = { ...round('r1', 'a', 0), content: lines.join('\n') };
    const parts = splitRound(long, 200);

    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every(({ id }) => id === 'r1')).toBe(true);
    expect(parts.every((part) => estimateTokens(part) <= 200)).toBe(true);
    expect(
      parts[0].content.startsWith(`[Part 1 of ${parts.length} of this round]\nUser: order a laptop`)
    ).toBe(true);
    expect(
      parts[1].content.startsWith(
        `[Part 2 of ${parts.length} of this round, which began: User: order a laptop]`
      )
    ).toBe(true);
    expect(parts.map(({ content }) => content.split('\n').slice(1).join('\n')).join('\n')).toBe(
      long.content
    );
    expect(splitRound(round('s', 'a', 10), 200)).toEqual([round('s', 'a', 10)]);
    expect(
      splitRound({ ...round('w', 'a', 0), content: 'y'.repeat(3000) }, 200)
        .map(({ content }) => content.split('\n')[1])
        .join('')
    ).toBe('y'.repeat(3000));
  });

  it('never batches rounds with different permissions, and keeps rounds without a conversation apart', () => {
    const rounds = [
      round('a1', 'a', 10, 'team-a'),
      round('x', undefined, 10, 'team-a'),
      round('b1', 'b', 10, 'team-b'),
      round('a2', 'a', 10, 'team-a'),
    ];

    expect(ids(batchByConversation(rounds, 1000))).toEqual([['a1', 'a2', 'x'], ['b1']]);
    expect(batchByConversation([], 1000)).toEqual([]);
  });
});

describe('batchRefsByConversation', () => {
  const turn = (turnId: string, session: string, tokens: number): DreamingMemory => ({
    ...round(`session:${session}/${turnId}`, session, tokens),
    attributes: { 'session.id': session, 'session.turn_id': turnId },
  });

  it('names the turns of each batch the way batchByConversation batches them', () => {
    const rounds = [turn('t1', 'a', 10), turn('t2', 'b', 10), turn('t3', 'a', 10)];

    expect(batchRefsByConversation(rounds, 20)).toEqual([
      [
        { session_id: 'a', turn_id: 't1' },
        { session_id: 'a', turn_id: 't3' },
      ],
      [{ session_id: 'b', turn_id: 't2' }],
    ]);
  });

  it('keeps the references of turns apart whose ids join to the same memory id', () => {
    const first = { ...turn('b/c', 'a', 100), id: 'session:a/b/c' };
    const second = { ...turn('c', 'a/b', 100), id: 'session:a/b/c' };

    const refs = batchRefsByConversation([first, second], 40).flat();

    expect(refs.filter(({ session_id: session }) => session === 'a')[0].parts?.from).toBe(0);
    expect(refs.filter(({ session_id: session }) => session === 'a/b')[0].parts?.from).toBe(0);
    expect(new Set(refs.map(({ session_id: session, turn_id: id }) => `${session}|${id}`))).toEqual(
      new Set(['a|b/c', 'a/b|c'])
    );
  });

  it('names the parts of a long turn each batch holds as one range', () => {
    const long = turn('long', 'a', 100);
    const batches = batchRefsByConversation([long], 40);
    const ranges = batches.flatMap((batch) => batch.map(({ parts }) => parts));

    expect(batches.length).toBeGreaterThan(1);
    expect(ranges[0]?.from).toBe(0);
    expect(ranges.every((range) => range && range.to > range.from)).toBe(true);
    expect(ranges[ranges.length - 1]?.to).toBe(splitRound(long, 40).length);
  });
});
