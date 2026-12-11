/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import {
  EMPTY_LIST_CHECK_BUDGET_MS,
  EMPTY_LIST_CHECK_STEPS_MS,
  useEmptyListCheck,
} from './use_empty_list_check';

const [FIRST, , , FOURTH] = EMPTY_LIST_CHECK_STEPS_MS;
const LAST = EMPTY_LIST_CHECK_STEPS_MS[EMPTY_LIST_CHECK_STEPS_MS.length - 1];

describe('useEmptyListCheck', () => {
  const onCheck = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
  });

  const render = (props: { isEmpty?: boolean; hasRows?: boolean } = {}) =>
    renderHook(
      (current) => useEmptyListCheck({ isEmpty: true, hasRows: false, onCheck, ...current }),
      {
        initialProps: props,
      }
    );

  /** A second at a time, so that the next wait is scheduled before time reaches it. */
  const advance = async (ms: number) => {
    for (let left = ms; left > 0; left -= 1000) {
      await act(async () => jest.advanceTimersByTime(Math.min(1000, left)));
    }
  };

  it('checks after the first wait, and then waits longer and longer', async () => {
    render();

    await advance(FIRST - 1);
    expect(onCheck).not.toHaveBeenCalled();
    await advance(1);
    expect(onCheck).toHaveBeenCalledTimes(1);

    // The fourth wait is longer than the first three.
    await advance(FIRST * 2 + FOURTH - 1);
    expect(onCheck).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(onCheck).toHaveBeenCalledTimes(4);
  });

  it('never waits longer than the last step', async () => {
    render();
    await advance(EMPTY_LIST_CHECK_STEPS_MS.reduce((sum, wait) => sum + wait, 0));
    const before = onCheck.mock.calls.length;

    await advance(2 * LAST);

    expect(onCheck).toHaveBeenCalledTimes(before + 2);
  });

  it('stops once the budget is spent, however long it stays empty', async () => {
    render();
    await advance(EMPTY_LIST_CHECK_BUDGET_MS);
    const before = onCheck.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    await advance(10 * EMPTY_LIST_CHECK_BUDGET_MS);

    expect(onCheck).toHaveBeenCalledTimes(before);
  });

  it('does not check a list that is not empty', async () => {
    render({ isEmpty: false });

    await advance(EMPTY_LIST_CHECK_BUDGET_MS);

    expect(onCheck).not.toHaveBeenCalled();
  });

  it('keeps its waits and its budget when the list is fetched again in between', async () => {
    const { rerender } = render();
    await advance(FIRST);
    expect(onCheck).toHaveBeenCalledTimes(1);

    // Loading, then empty again: the second wait is the next, not the first over.
    rerender({ isEmpty: false });
    rerender({ isEmpty: true });
    await advance(EMPTY_LIST_CHECK_STEPS_MS[1] - 1);
    expect(onCheck).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(onCheck).toHaveBeenCalledTimes(2);
  });

  it('starts over once the list has rows', async () => {
    const { rerender } = render();
    await advance(EMPTY_LIST_CHECK_BUDGET_MS);
    const before = onCheck.mock.calls.length;

    rerender({ isEmpty: false, hasRows: true });
    rerender({ isEmpty: true, hasRows: false });
    await advance(FIRST);

    expect(onCheck).toHaveBeenCalledTimes(before + 1);
  });

  it('starts over when asked to, as when the user refreshes', async () => {
    const { result } = render();
    await advance(EMPTY_LIST_CHECK_BUDGET_MS);
    const before = onCheck.mock.calls.length;

    await act(async () => result.current.restart());
    await advance(FIRST);

    expect(onCheck).toHaveBeenCalledTimes(before + 1);
  });

  it('calls the latest callback without restarting the wait', async () => {
    const latest = jest.fn();
    const { rerender } = renderHook(
      ({ callback }) => useEmptyListCheck({ isEmpty: true, hasRows: false, onCheck: callback }),
      { initialProps: { callback: onCheck } }
    );
    await advance(FIRST - 1);

    rerender({ callback: latest });
    await advance(1);

    expect(onCheck).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
