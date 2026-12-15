/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

/**
 * Whether the load of `requestKey` has lasted longer than `delayMs`; `false` again once it ends, and
 * from the start of a request that replaces it while loading, e.g. for a new query.
 */
export const useIsSlowLoad = (isLoading: boolean, delayMs: number, requestKey = ''): boolean => {
  // The request the delay passed for, so a replacing one starts over without a frame of the last's.
  const [slowRequest, setSlowRequest] = useState<string>();

  useEffect(() => {
    if (!isLoading) {
      setSlowRequest(undefined);
      return undefined;
    }
    const timer = setTimeout(() => setSlowRequest(requestKey), delayMs);
    return () => clearTimeout(timer);
  }, [isLoading, delayMs, requestKey]);

  return isLoading && slowRequest === requestKey;
};
