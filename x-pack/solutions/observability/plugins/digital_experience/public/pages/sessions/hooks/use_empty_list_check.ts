/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import useLatest from 'react-use/lib/useLatest';

/**
 * How long to wait before each check of an empty list, the last one repeating: soon at first, as
 * the first sessions of an application usually show up within a minute or two, then less often,
 * as an application that has none may not get any.
 */
export const EMPTY_LIST_CHECK_STEPS_MS = [
  5_000, 5_000, 5_000, 10_000, 10_000, 10_000, 20_000, 20_000, 30_000,
] as const;

/** Checks stop this long after the list was first seen empty; refreshing it starts them again. */
export const EMPTY_LIST_CHECK_BUDGET_MS = 5 * 60 * 1000;

/**
 * Calls `onCheck` now and then while a list is empty and `isEmpty`, with growing waits and for a
 * limited time, so a list that stays empty is not asked about forever. The waits and the budget
 * carry over a list that is fetched again meanwhile (`isEmpty` is off while it loads); they start
 * over once the list has rows (`hasRows`), or on `restart`, which a refresh the user asked for
 * calls.
 */
export const useEmptyListCheck = ({
  isEmpty,
  hasRows,
  onCheck,
}: {
  isEmpty: boolean;
  hasRows: boolean;
  onCheck: () => void;
}): { restart: () => void } => {
  const startedAt = useRef<number | null>(null);
  const [checks, setChecks] = useState(0);
  // Read when a check is due, so a new callback does not restart the wait.
  const latestOnCheck = useLatest(onCheck);

  const restart = useCallback(() => {
    startedAt.current = null;
    setChecks(0);
  }, []);

  useEffect(() => {
    if (hasRows) {
      restart();
    }
  }, [hasRows, restart]);

  useEffect(() => {
    if (!isEmpty) {
      return;
    }
    const now = Date.now();
    startedAt.current ??= now;
    const wait = EMPTY_LIST_CHECK_STEPS_MS[Math.min(checks, EMPTY_LIST_CHECK_STEPS_MS.length - 1)];
    if (now - startedAt.current + wait > EMPTY_LIST_CHECK_BUDGET_MS) {
      return;
    }
    const timer = setTimeout(() => {
      setChecks((count) => count + 1);
      latestOnCheck.current();
    }, wait);
    return () => clearTimeout(timer);
  }, [isEmpty, checks, latestOnCheck]);

  return { restart };
};
