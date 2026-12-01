/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

export interface UseHasSettledParams {
  /**
   * Identifies what is being loaded, for example a rule id. The hook starts over when it changes.
   */
  key: string | undefined;
  /**
   * Whether a request for that key is in flight. This includes the refetch of data that is already cached.
   */
  isLoading: boolean;
}

/**
 * Returns true once the first load of the given key has finished, and keeps returning true while the same key is
 * refetched in the background. Returns false again when the key changes, until the load of the new key finishes.
 * Use it to wait once for cached data to be revalidated, without holding back work on every later refetch.
 */
export const useHasSettled = ({ key, isLoading }: UseHasSettledParams): boolean => {
  const [settled, setSettled] = useState<{ key: string | undefined } | null>(null);

  useEffect(() => {
    if (!isLoading) {
      setSettled((previous) => (previous && previous.key === key ? previous : { key }));
    }
  }, [isLoading, key]);

  return settled !== null && settled.key === key;
};
