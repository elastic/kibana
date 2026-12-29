/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

/**
 * Whether the load of `requestKey` has lasted longer than `delayMs`; `false` again once it ends, and
 * from the start of a request that replaces it while loading, even one for a query used before.
 */
export const useIsSlowLoad = (isLoading: boolean, delayMs: number, requestKey = ''): boolean => {
  // Each load and each request that replaces it is a new generation, set while rendering so no
  // frame shows the last one's notice: React re-renders before committing.
  const [load, setLoad] = useState({ isLoading, requestKey, generation: 0 });
  if (load.isLoading !== isLoading || load.requestKey !== requestKey) {
    setLoad({ isLoading, requestKey, generation: load.generation + 1 });
  }
  const { generation } = load;
  const [slowGeneration, setSlowGeneration] = useState<number>();

  useEffect(() => {
    if (!isLoading) {
      return undefined;
    }
    const timer = setTimeout(() => setSlowGeneration(generation), delayMs);
    return () => clearTimeout(timer);
  }, [isLoading, delayMs, generation]);

  return isLoading && slowGeneration === generation;
};
