/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

const LIVE_CHECK_DELAY_MS = 800;

/** Started by a check right before it sends its request. */
export type BeginCheck = () => {
  /** Aborted when a newer check or a cancel replaces this one. */
  signal: AbortSignal;
  /** Whether this is still the latest check, so its result should be used. */
  isCurrent: () => boolean;
};

/**
 * Runs `check` on the pipeline text once typing stops. A newer check or `cancelCheck` cancels the
 * running one, so only the latest result is used.
 */
export const usePipelineCheck = (
  check: (text: string, begin: BeginCheck) => Promise<void>
): {
  isChecking: boolean;
  scheduleCheck: (text: string) => void;
  cancelCheck: () => void;
} => {
  const [isChecking, setIsChecking] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const checkIdRef = useRef(0);
  const abortRef = useRef<AbortController>();

  const cancelCheck = useCallback(() => {
    clearTimeout(timerRef.current);
    abortRef.current?.abort();
    checkIdRef.current += 1;
    setIsChecking(false);
  }, []);

  useEffect(
    () => () => {
      clearTimeout(timerRef.current);
      abortRef.current?.abort();
    },
    []
  );

  const runCheck = useCallback(
    async (text: string) => {
      let isCurrent = () => false;
      const begin: BeginCheck = () => {
        checkIdRef.current += 1;
        const checkId = checkIdRef.current;
        abortRef.current?.abort();
        const abortController = new AbortController();
        abortRef.current = abortController;
        isCurrent = () => checkId === checkIdRef.current;
        setIsChecking(true);
        return { signal: abortController.signal, isCurrent };
      };
      try {
        await check(text, begin);
      } finally {
        if (isCurrent()) setIsChecking(false);
      }
    },
    [check]
  );

  const scheduleCheck = useCallback(
    (text: string) => {
      cancelCheck();
      timerRef.current = setTimeout(() => runCheck(text), LIVE_CHECK_DELAY_MS);
    },
    [cancelCheck, runCheck]
  );

  return { isChecking, scheduleCheck, cancelCheck };
};
