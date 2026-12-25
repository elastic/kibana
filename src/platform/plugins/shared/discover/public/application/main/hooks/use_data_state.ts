/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useState, useEffect } from 'react';
import type { BehaviorSubject } from 'rxjs';
import type { DataMsg } from '../state_management/discover_data_state_container';

interface UseDataStateOptions {
  /**
   * Also update when `result` changes while `fetchStatus` stays the same, e.g. the rows of a
   * streamed response arriving in several batches. By default only status changes are tracked.
   */
  updateOnResultChange?: boolean;
}

export function useDataState<T extends DataMsg>(
  data$: BehaviorSubject<T>,
  { updateOnResultChange = false }: UseDataStateOptions = {}
) {
  const [fetchState, setFetchState] = useState<T>(data$.getValue());

  useEffect(() => {
    const subscription = data$.subscribe((next) => {
      // A message without a `result` key keeps the current one when merged below, so it can't be
      // compared: it would never converge and the state would be set on every emission.
      const resultChanged =
        updateOnResultChange &&
        'result' in next &&
        (next as { result?: unknown }).result !== (fetchState as { result?: unknown }).result;
      if (next.fetchStatus !== fetchState.fetchStatus || resultChanged) {
        setFetchState({ ...fetchState, ...next, ...(next.error ? {} : { error: undefined }) });
      }
    });
    return () => subscription.unsubscribe();
  }, [data$, fetchState, setFetchState, updateOnResultChange]);
  return fetchState;
}
