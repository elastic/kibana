/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../../common/time';
import { fillSparseHistory } from './fill_sparse_history';

const T0 = 1_700_000_040_000; // on a minute boundary
const minute = (n: number) => T0 + n * MINUTE_MS;

const fill = (input: Partial<Parameters<typeof fillSparseHistory>[0]>) =>
  fillSparseHistory({
    samples: [],
    occupiedMinutes: [],
    evaluatedMinutes: [],
    before: minute(10),
    ...input,
  });

const zerosOf = (result: ReturnType<typeof fill>) =>
  result.filter(({ filled }) => filled).map(({ bucket_start: start }) => start);

describe('fillSparseHistory', () => {
  it('adds a zero for an evaluated minute with no reading and keeps the readings', () => {
    const result = fill({
      samples: [{ bucket_start: minute(1), value: 7 }],
      occupiedMinutes: [minute(1)],
      evaluatedMinutes: [minute(0), minute(1), minute(2)],
    });

    expect(result).toEqual([
      { bucket_start: minute(0), value: 0, filled: true },
      { bucket_start: minute(1), value: 7, filled: false },
      { bucket_start: minute(2), value: 0, filled: true },
    ]);
  });

  it('does not fill a minute occupied by a reading that is not a sample', () => {
    // a `no_data` reading, or one in another unit, occupies its minute but gives no sample
    const result = fill({
      samples: [],
      occupiedMinutes: [minute(1), minute(3)],
      evaluatedMinutes: [minute(0), minute(1), minute(2), minute(3)],
    });

    expect(zerosOf(result)).toEqual([minute(0), minute(2)]);
  });

  it('treats an off-grid reading as occupying its own minute', () => {
    const result = fill({
      occupiedMinutes: [minute(1) + 25_000],
      evaluatedMinutes: [minute(0), minute(1), minute(2)],
    });

    expect(zerosOf(result)).toEqual([minute(0), minute(2)]);
  });

  it('floors off-grid evaluated minutes and adds one zero when they land in the same minute', () => {
    const result = fill({
      evaluatedMinutes: [minute(2) + 1_000, minute(2) + 59_000],
    });

    expect(zerosOf(result)).toEqual([minute(2)]);
  });

  it('adds one zero for a duplicated evaluated minute', () => {
    const result = fill({ evaluatedMinutes: [minute(2), minute(2), minute(2)] });

    expect(zerosOf(result)).toEqual([minute(2)]);
  });

  it('sorts the result whatever order evaluated minutes and samples arrive in', () => {
    const result = fill({
      samples: [
        { bucket_start: minute(5), value: 9 },
        { bucket_start: minute(1), value: 8 },
      ],
      occupiedMinutes: [minute(1), minute(5)],
      evaluatedMinutes: [minute(6), minute(0), minute(3)],
    });

    expect(result.map(({ bucket_start: start }) => start)).toEqual([
      minute(0),
      minute(1),
      minute(3),
      minute(5),
      minute(6),
    ]);
  });

  it('leaves out evaluated minutes at or after `before`', () => {
    const result = fill({
      before: minute(4),
      evaluatedMinutes: [minute(2), minute(3), minute(4), minute(5)],
    });

    expect(zerosOf(result)).toEqual([minute(2), minute(3)]);
  });

  it('floors an off-grid `before`, so its own minute is not history', () => {
    const result = fill({
      before: minute(4) + 30_000,
      evaluatedMinutes: [minute(3), minute(4)],
    });

    expect(zerosOf(result)).toEqual([minute(3)]);
  });

  it('adds nothing for an empty evaluatedMinutes', () => {
    const samples = [{ bucket_start: minute(1), value: 4 }];

    expect(fill({ samples, occupiedMinutes: [minute(1)] })).toEqual([
      { bucket_start: minute(1), value: 4, filled: false },
    ]);
  });
});
