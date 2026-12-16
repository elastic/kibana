/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_BULK_SELECTION,
  capSelection,
  getBulkResultKind,
  getRetainedSelection,
  runBulkAction,
  type BulkOutcome,
} from './bulk_actions';

const rowsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `r${index}` }));

describe('runBulkAction', () => {
  it('runs the action once per row and sorts the rows by outcome, in row order', async () => {
    const action = jest.fn(async ({ id }: { id: string }): Promise<BulkOutcome> => {
      if (id === 'r1' || id === 'r6') {
        throw new Error('nope');
      }
      return id === 'r3' ? 'skipped' : 'succeeded';
    });

    const result = await runBulkAction(rowsOf(8), action);

    expect(action).toHaveBeenCalledTimes(8);
    expect(result).toEqual({
      succeeded: ['r0', 'r2', 'r4', 'r5', 'r7'],
      failed: ['r1', 'r6'],
      skipped: ['r3'],
    });
  });

  it('keeps going after a failure', async () => {
    const result = await runBulkAction(rowsOf(3), async ({ id }) => {
      if (id === 'r0') {
        throw new Error('nope');
      }
      return 'succeeded';
    });

    expect(result.succeeded).toEqual(['r1', 'r2']);
    expect(result.failed).toEqual(['r0']);
  });

  it('writes a few rows at a time', async () => {
    let running = 0;
    let mostRunning = 0;

    await runBulkAction(rowsOf(20), async () => {
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await Promise.resolve();
      running -= 1;
      return 'succeeded';
    });

    expect(mostRunning).toBeGreaterThan(1);
    expect(mostRunning).toBeLessThanOrEqual(5);
  });

  it('does nothing for no rows', async () => {
    const action = jest.fn();

    expect(await runBulkAction([], action)).toEqual({ succeeded: [], failed: [], skipped: [] });
    expect(action).not.toHaveBeenCalled();
  });
});

describe('getRetainedSelection', () => {
  it('keeps the rows that failed or were skipped selected', () => {
    expect(getRetainedSelection({ succeeded: ['a'], failed: ['b', 'c'], skipped: ['d'] })).toEqual([
      'b',
      'c',
      'd',
    ]);
  });
});

describe('capSelection', () => {
  it('keeps at most the bulk limit', () => {
    expect(capSelection(rowsOf(MAX_BULK_SELECTION + 10))).toHaveLength(MAX_BULK_SELECTION);
    expect(capSelection(rowsOf(3))).toHaveLength(3);
  });
});

describe('getBulkResultKind', () => {
  it.each([
    [{ succeeded: ['a'], failed: [], skipped: [] }, 'success'],
    [{ succeeded: ['a'], failed: ['b'], skipped: [] }, 'warning'],
    [{ succeeded: ['a'], failed: [], skipped: ['b'] }, 'warning'],
    [{ succeeded: [], failed: [], skipped: ['b'] }, 'warning'],
    [{ succeeded: [], failed: ['b'], skipped: [] }, 'danger'],
  ] as const)('reports %j as %s', (result, expected) => {
    expect(
      getBulkResultKind({
        succeeded: [...result.succeeded],
        failed: [...result.failed],
        skipped: [...result.skipped],
      })
    ).toBe(expected);
  });
});
