/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRIAGER_BATCH_MAX } from '../../../../common/detection_triager_answer';
import { triageCandidate } from '../../../test_utils/triager_fixtures';
import { getCapacity, needsTriage, planBatches } from './plan_triage';
import type { TriageCandidate } from './types';

const ids = (candidates: readonly TriageCandidate[]) => candidates.map(({ caseId }) => caseId);

describe('getCapacity', () => {
  it('is the calls left times the batch size without a deadline', () => {
    expect(getCapacity({ callsLeft: 3, now: 0, timeoutMs: 60_000 })).toBe(3 * TRIAGER_BATCH_MAX);
  });

  it('is limited by the calls that fit before the deadline', () => {
    expect(getCapacity({ callsLeft: 8, deadline: 150_000, now: 0, timeoutMs: 60_000 })).toBe(
      2 * TRIAGER_BATCH_MAX
    );
  });

  it('is 0 when the deadline has passed or no call is left', () => {
    expect(getCapacity({ callsLeft: 8, deadline: 1_000, now: 5_000, timeoutMs: 60_000 })).toBe(0);
    expect(getCapacity({ callsLeft: 0, now: 0, timeoutMs: 60_000 })).toBe(0);
  });
});

describe('planBatches', () => {
  it('keeps the latest candidate of a series and supersedes the older ones', () => {
    const old = triageCandidate('a-old', { groupHash: 'g', at: 1 });
    const latest = triageCandidate('a-new', { groupHash: 'g', at: 3 });
    const middle = triageCandidate('a-mid', { groupHash: 'g', at: 2 });

    const { batches, superseded, templated } = planBatches({
      candidates: [old, latest, middle],
      capacity: 10,
    });

    expect(batches.map(ids)).toEqual([['a-new']]);
    expect(ids(superseded).sort()).toEqual(['a-mid', 'a-old']);
    expect(templated).toEqual([]);
  });

  it('tells series of different strategies apart even with the same group hash', () => {
    const { batches } = planBatches({
      candidates: [
        triageCandidate('a', { groupHash: 'g', strategyId: 's1' }),
        triageCandidate('b', { groupHash: 'g', strategyId: 's2' }),
      ],
      capacity: 10,
    });

    expect(batches.flat()).toHaveLength(2);
  });

  it('breaks ties on time by case id, whatever the input order', () => {
    const first = triageCandidate('a', { groupHash: 'g', at: 5 });
    const second = triageCandidate('b', { groupHash: 'g', at: 5 });

    expect(ids(planBatches({ candidates: [first, second], capacity: 10 }).batches.flat())).toEqual([
      'b',
    ]);
    expect(ids(planBatches({ candidates: [second, first], capacity: 10 }).batches.flat())).toEqual([
      'b',
    ]);
  });

  it('serves a quiet queue next to a loud one', () => {
    const loud = Array.from({ length: 6 }, (_, index) =>
      triageCandidate(`loud-${index}`, { queue: 'loud', at: index })
    );
    const quiet = [triageCandidate('quiet-0', { queue: 'quiet', at: 100 })];

    const { batches, templated } = planBatches({ candidates: [...loud, ...quiet], capacity: 3 });

    expect(ids(batches.flat())).toEqual(['loud-0', 'loud-1', 'quiet-0']);
    expect(ids(templated)).toEqual(['loud-2', 'loud-3', 'loud-4', 'loud-5']);
  });

  it('starts the round robin after the cursor and returns the queue served last', () => {
    const candidates = ['a', 'b', 'c'].map((queue) => triageCandidate(`${queue}-0`, { queue }));

    const plan = planBatches({ candidates, capacity: 2, cursor: 'a' });

    expect(ids(plan.batches.flat()).sort()).toEqual(['b-0', 'c-0']);
    expect(plan.cursor).toBe('c');
    expect(planBatches({ candidates, capacity: 2, cursor: 'c' }).cursor).toBe('b');
  });

  it('serves every queue in turn when each run passes on the cursor of the last', () => {
    const queues = ['a', 'b', 'c'];
    const candidatesOf = (run: number) =>
      queues.map((queue) => triageCandidate(`${queue}-${run}`, { queue, at: run }));

    let cursor: string | undefined;
    const served: string[] = [];
    for (let run = 0; run < 3; run++) {
      const plan = planBatches({ candidates: candidatesOf(run), capacity: 1, cursor });
      served.push(...plan.batches.flat().map(({ queue }) => queue));
      cursor = plan.cursor;
    }

    expect(served).toEqual(['a', 'b', 'c']);
  });

  it('wraps past the last queue and keeps the cursor when nothing is served', () => {
    const candidates = [triageCandidate('a-0', { queue: 'a' })];

    expect(ids(planBatches({ candidates, capacity: 1, cursor: 'z' }).batches.flat())).toEqual([
      'a-0',
    ]);
    expect(planBatches({ candidates, capacity: 0, cursor: 'z' }).cursor).toBe('z');
  });

  it('sorts the chosen set oldest first and chunks it by the batch size', () => {
    const candidates = Array.from({ length: TRIAGER_BATCH_MAX + 2 }, (_, index) =>
      triageCandidate(`c-${String(index).padStart(2, '0')}`, {
        queue: `q-${index % 3}`,
        at: 1_000 - index,
      })
    );

    const { batches } = planBatches({ candidates, capacity: 100 });

    expect(batches.map((batch) => batch.length)).toEqual([TRIAGER_BATCH_MAX, 2]);
    const times = batches.flat().map(({ at }) => at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('sends everything to the template when there is no capacity', () => {
    const candidates = [triageCandidate('a'), triageCandidate('b', { groupHash: 'other' })];

    const { batches, templated } = planBatches({ candidates, capacity: 0 });

    expect(batches).toEqual([]);
    expect(ids(templated)).toEqual(['a', 'b']);
  });

  it('puts every candidate in exactly one of batches, templated and superseded', () => {
    const latest = triageCandidate('checkout-new', { groupHash: 'checkout', at: 2 });
    const earlier = triageCandidate('checkout-old', { groupHash: 'checkout', at: 1 });
    const overflow = triageCandidate('payments', { at: 3 });

    const { batches, templated, superseded } = planBatches({
      candidates: [latest, overflow, earlier],
      capacity: 1,
    });

    expect(batches.map(ids)).toEqual([['checkout-new']]);
    expect(ids(templated)).toEqual(['payments']);
    expect(ids(superseded)).toEqual(['checkout-old']);
  });
});

describe('needsTriage', () => {
  it.each(['new_event', 'new_episode'] as const)('asks for a %s', (kind) => {
    expect(needsTriage({ kind, signal: {} })).toBe(true);
  });

  it('does not ask for a continued signal', () => {
    expect(needsTriage({ kind: 'continued', signal: { service: 'api' } })).toBe(false);
  });

  it('asks for an uncertain join', () => {
    expect(needsTriage({ kind: 'join', decision: 'ask', signal: { service: 'api' } })).toBe(true);
  });

  it('asks for a confident join that adds a service to its event', () => {
    expect(
      needsTriage({
        kind: 'join',
        decision: 'join',
        event: { services: ['db'] },
        signal: { service: 'api' },
      })
    ).toBe(true);
  });

  it('does not ask for a confident join on a service the event already has', () => {
    expect(
      needsTriage({
        kind: 'join',
        decision: 'join',
        event: { services: ['db', 'api'] },
        signal: { service: 'api' },
      })
    ).toBe(false);
  });

  it('does not ask when a confident join cannot tell its service or its event', () => {
    expect(needsTriage({ kind: 'join', decision: 'join', signal: { service: 'api' } })).toBe(false);
    expect(
      needsTriage({ kind: 'join', decision: 'join', event: { services: [] }, signal: {} })
    ).toBe(false);
  });
});
