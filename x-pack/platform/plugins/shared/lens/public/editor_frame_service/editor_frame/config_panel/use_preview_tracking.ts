/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useRef, useState } from 'react';

/**
 * Tracks whether any ES|QL preview request is in flight. Requests are counted, so
 * overlapping or aborted ones cannot clear the loading state early. A request can call
 * `settle` to report its results early, once they are in the grid state.
 */
export const usePreviewTracking = (): {
  isLoading: boolean;
  track: <T>(request: (settle: () => void) => Promise<T>) => Promise<T>;
} => {
  // Starts loading: the initial preview request is sent right after the editor mounts.
  const [isLoading, setIsLoading] = useState(true);
  const pendingRef = useRef(0);

  const track = useCallback(async <T>(request: (settle: () => void) => Promise<T>): Promise<T> => {
    pendingRef.current += 1;
    setIsLoading(true);
    let isSettled = false;
    const settle = () => {
      if (isSettled) return;
      isSettled = true;
      pendingRef.current -= 1;
      setIsLoading(pendingRef.current > 0);
    };
    try {
      return await request(settle);
    } finally {
      settle();
    }
  }, []);

  return { isLoading, track };
};
