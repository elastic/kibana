/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The event loop budget, in `@kbn/graph-algorithms`'s shape: a long loop asks `spent()` as it goes
 * and, once the slice is used, gives the event loop a turn with `yield()`, which stops the work if
 * it was aborted. `NO_BUDGET` never pauses: the work runs to its end on the caller's thread.
 */
import assert from 'node:assert/strict';
import {
  CHECKS_PER_CLOCK_READ,
  NO_BUDGET,
  eventLoopBudget,
  runToEnd,
  runWithin,
} from './event_loop_budget';

function* counting(budget: { spent: () => boolean }, upTo: number): Generator<void, number> {
  let total = 0;
  for (let i = 0; i < upTo; i++) {
    if (budget.spent()) yield;
    total += i;
  }
  return total;
}

describe('eventLoopBudget', () => {
  it('reads the clock only every so many checks', () => {
    const budget = eventLoopBudget(new AbortController().signal, 0);
    const answers = Array.from({ length: 2 * CHECKS_PER_CLOCK_READ }, () => budget.spent());
    assert.deepEqual(
      answers.map((spent, i) => (spent ? i + 1 : 0)).filter((i) => i > 0),
      [CHECKS_PER_CLOCK_READ, 2 * CHECKS_PER_CLOCK_READ]
    );
  });

  it('gives the event loop a turn, then starts a new slice', async () => {
    const budget = eventLoopBudget(new AbortController().signal, 60_000);
    let ran = false;
    setImmediate(() => (ran = true));
    await budget.yield();
    assert.equal(ran, true);
    for (let i = 0; i < 3 * CHECKS_PER_CLOCK_READ; i++) assert.equal(budget.spent(), false);
  });

  it('stops the work at the next turn once aborted', async () => {
    const control = new AbortController();
    const budget = eventLoopBudget(control.signal, 0);
    control.abort();
    await assert.rejects(budget.yield(), { name: 'AbortError' });
  });
});

describe('runToEnd and runWithin', () => {
  it('with no budget, run to the end without a pause and give the same answer', async () => {
    assert.equal(NO_BUDGET.spent(), false);
    const want = (5000 * 4999) / 2;
    assert.equal(runToEnd(counting(NO_BUDGET, 5000)), want);
    assert.equal(await runWithin(counting(NO_BUDGET, 5000), NO_BUDGET), want);
  });

  it('within a budget, pause where the work yields and give the same answer', async () => {
    const budget = eventLoopBudget(new AbortController().signal, 0);
    let turns = 0;
    const tick = () => {
      turns++;
      if (turns < 1e6) timer = setImmediate(tick);
    };
    let timer = setImmediate(tick);
    const total = await runWithin(counting(budget, 10 * CHECKS_PER_CLOCK_READ), budget);
    clearImmediate(timer);
    assert.equal(total, (10 * CHECKS_PER_CLOCK_READ * (10 * CHECKS_PER_CLOCK_READ - 1)) / 2);
    assert.ok(turns >= 9, `${turns} turns of the event loop`);
  });
});
