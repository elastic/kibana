/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { type BuildRun, findConsistentFailure, verdictOf } from './rule';

const run = (build: number, overrides: Partial<BuildRun> = {}): BuildRun => ({
  build,
  lastAt: new Date('2026-10-16T10:00:00.000Z'),
  passed: 0,
  failed: 0,
  recovered: 0,
  skipped: 0,
  settled: false,
  ...overrides,
});

const passed = (build: number) => run(build, { passed: 1 });
/** Both the job and its retry reported a failure. */
const failed = (build: number) => run(build, { failed: 2, settled: true });
/** The job reported a failure, its retry has not reported yet. */
const pending = (build: number) => run(build, { failed: 1 });
/** Failed, then passed on a retry: in the run for Playwright, of the job for the rest. */
const recoveredInRun = (build: number) => run(build, { recovered: 1 });
const recoveredOnRetry = (build: number) => run(build, { failed: 1, passed: 1, settled: true });
const skipped = (build: number) => run(build, { skipped: 1 });

const passes = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => passed(from + index));

describe('verdictOf', () => {
  it('tells the five outcomes of a build apart', () => {
    expect(verdictOf(passed(1))).toBe('passed');
    expect(verdictOf(failed(1))).toBe('failed');
    expect(verdictOf(pending(1))).toBe('pending');
    expect(verdictOf(recoveredInRun(1))).toBe('recovered');
    expect(verdictOf(recoveredOnRetry(1))).toBe('recovered');
    expect(verdictOf(skipped(1))).toBe('skipped');
  });

  it('takes a single failed attempt as failed once the build is settled', () => {
    expect(verdictOf(run(1, { failed: 1, settled: true }))).toBe('failed');
  });
});

describe('findConsistentFailure', () => {
  const history = passes(1, 20);

  it('finds a build that failed every attempt and one that passed on retry, in either order', () => {
    expect(findConsistentFailure([...history, failed(21), recoveredOnRetry(22)])).toEqual({
      failingBuilds: [failed(21), recoveredOnRetry(22)],
      lastPassingBuild: passed(20),
    });
    expect(findConsistentFailure([...history, recoveredInRun(21), failed(22)])).toEqual({
      failingBuilds: [recoveredInRun(21), failed(22)],
      lastPassingBuild: passed(20),
    });
  });

  it('finds two builds that failed every attempt', () => {
    expect(findConsistentFailure([...history, failed(21), failed(22)])).toEqual({
      failingBuilds: [failed(21), failed(22)],
      lastPassingBuild: passed(20),
    });
  });

  it('finds a real break at its second build, before and after that build was retried', () => {
    // kibana-on-merge #118331 failed every attempt, #118332 passed on retry
    const before = passes(118311, 20);

    expect(findConsistentFailure([...before, pending(118331)])).toBeUndefined();
    expect(findConsistentFailure([...before, failed(118331)])).toBeUndefined();
    expect(findConsistentFailure([...before, failed(118331), pending(118332)])).toEqual({
      failingBuilds: [failed(118331), pending(118332)],
      lastPassingBuild: passed(118330),
    });
    expect(findConsistentFailure([...before, failed(118331), recoveredOnRetry(118332)])).toEqual({
      failingBuilds: [failed(118331), recoveredOnRetry(118332)],
      lastPassingBuild: passed(118330),
    });
  });

  it('takes a pending build as the other failing build, never as the one that failed every attempt', () => {
    expect(findConsistentFailure([...history, failed(21), pending(22)])).toEqual({
      failingBuilds: [failed(21), pending(22)],
      lastPassingBuild: passed(20),
    });
    // the first failing build's retry reports after the next build's
    expect(findConsistentFailure([...history, pending(21), failed(22)])).toEqual({
      failingBuilds: [pending(21), failed(22)],
      lastPassingBuild: passed(20),
    });
    expect(findConsistentFailure([...history, pending(21), pending(22)])).toBeUndefined();
    expect(findConsistentFailure([...history, pending(21), recoveredOnRetry(22)])).toBeUndefined();
  });

  it('allows passing builds between the two, within the builds the rule gives', () => {
    expect(
      findConsistentFailure([...history, failed(21), ...passes(22, 3), recoveredOnRetry(25)])
    ).toEqual({
      failingBuilds: [failed(21), recoveredOnRetry(25)],
      lastPassingBuild: passed(20),
    });
    // the sixth build, counting the first failing one
    expect(
      findConsistentFailure([...history, failed(21), ...passes(22, 4), recoveredOnRetry(26)])
    ).toBeUndefined();
    expect(
      findConsistentFailure([...history, failed(21), passed(22), recoveredOnRetry(23)], {
        withinBuilds: 2,
        cleanRunsBefore: 20,
      })
    ).toBeUndefined();
  });

  it('needs a build that failed every attempt', () => {
    expect(
      findConsistentFailure([...history, recoveredOnRetry(21), recoveredInRun(22)])
    ).toBeUndefined();
    // the first failing builds decide: one that failed every attempt comes too late
    expect(
      findConsistentFailure([...history, recoveredOnRetry(21), ...passes(22, 4), failed(26)])
    ).toBeUndefined();
  });

  it('needs another failing build next to the one that failed every attempt', () => {
    expect(findConsistentFailure([...history, failed(21)])).toBeUndefined();
    expect(findConsistentFailure([...history, failed(21), ...passes(22, 4)])).toBeUndefined();
  });

  it('needs a clean history, which a recovered or pending build is not', () => {
    const broken = [failed(27), recoveredOnRetry(28)];

    expect(
      findConsistentFailure([...passes(1, 10), recoveredInRun(11), ...passes(12, 15), ...broken])
    ).toBeUndefined();
    expect(
      findConsistentFailure([...passes(1, 10), pending(11), ...passes(12, 15), ...broken])
    ).toBeUndefined();
    expect(
      findConsistentFailure([...passes(1, 10), failed(11), ...passes(12, 15), ...broken])
    ).toBeUndefined();
  });

  it('only looks as far back as the rule asks', () => {
    const recent = [...passes(2, 20), failed(22), recoveredOnRetry(23)];

    expect(findConsistentFailure([failed(1), ...recent])).toEqual({
      failingBuilds: [failed(22), recoveredOnRetry(23)],
      lastPassingBuild: passed(21),
    });
    expect(findConsistentFailure([failed(1), ...recent.slice(1)])).toBeUndefined();
  });

  it('accepts a shorter clean history than asked, as a new test has', () => {
    expect(findConsistentFailure([passed(1), failed(2), recoveredOnRetry(3)])).toEqual({
      failingBuilds: [failed(2), recoveredOnRetry(3)],
      lastPassingBuild: passed(1),
    });
    expect(findConsistentFailure([failed(1), pending(2)])).toEqual({
      failingBuilds: [failed(1), pending(2)],
      lastPassingBuild: undefined,
    });
  });

  it('keeps finding the break on later builds, with every failing build since it began', () => {
    const runs = [
      ...history,
      failed(21),
      recoveredOnRetry(22),
      ...passes(23, 4),
      recoveredInRun(27),
      failed(28),
      passed(29),
      pending(30),
    ];

    expect(findConsistentFailure(runs)).toEqual({
      failingBuilds: [
        failed(21),
        recoveredOnRetry(22),
        recoveredInRun(27),
        failed(28),
        pending(30),
      ],
      lastPassingBuild: passed(20),
    });
  });

  it('takes the break as over once the test passed as many builds in a row as the rule gives', () => {
    const fixed = [...history, failed(21), recoveredOnRetry(22), ...passes(23, 5)];

    expect(findConsistentFailure(fixed)).toBeUndefined();
    // a failure after that is neither the old break nor, without a clean history, a new one
    expect(findConsistentFailure([...fixed, pending(28)])).toBeUndefined();
    expect(findConsistentFailure([...fixed, failed(28), failed(29)])).toBeUndefined();
  });

  it('finds a new break after a clean history again', () => {
    const runs = [failed(1), recoveredOnRetry(2), ...passes(3, 20), failed(23)];

    expect(findConsistentFailure(runs)).toBeUndefined();
    expect(findConsistentFailure([...runs, pending(24)])).toEqual({
      failingBuilds: [failed(23), pending(24)],
      lastPassingBuild: passed(22),
    });
  });

  it('does not count skipped builds as runs, but a skip in the latest build as dealt with', () => {
    // the failure is 20 runs back only because the skip does not count
    expect(
      findConsistentFailure([
        failed(1),
        ...passes(2, 19),
        skipped(21),
        failed(22),
        recoveredOnRetry(23),
      ])
    ).toBeUndefined();
    // the fifth build, counting the first failing one, only because the skip does not count
    expect(
      findConsistentFailure([
        ...history,
        failed(21),
        skipped(22),
        ...passes(23, 3),
        recoveredOnRetry(26),
      ])
    ).toEqual({
      failingBuilds: [failed(21), recoveredOnRetry(26)],
      lastPassingBuild: passed(20),
    });
    expect(
      findConsistentFailure([...history, failed(21), failed(22), skipped(23)])
    ).toBeUndefined();
  });

  it('ignores the history when asked for no clean runs, still naming the last pass', () => {
    const rule = { withinBuilds: 2, cleanRunsBefore: 0 };

    expect(
      findConsistentFailure([passed(1), failed(2), passed(3), failed(4), failed(5)], rule)
    ).toEqual({
      failingBuilds: [failed(4), failed(5)],
      lastPassingBuild: passed(3),
    });
  });

  it('orders the runs by build', () => {
    expect(findConsistentFailure([recoveredOnRetry(22), ...history, failed(21)])).toEqual({
      failingBuilds: [failed(21), recoveredOnRetry(22)],
      lastPassingBuild: passed(20),
    });
  });

  it('finds nothing in no runs', () => {
    expect(findConsistentFailure([])).toBeUndefined();
  });
});
