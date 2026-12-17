/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useQueryClient } from '@kbn/react-query';
import type { TrailListResponse, TrailRange } from '@kbn/alertzero-common';
import { queryKeys } from '../../query_keys';

export interface TrailRunTotals {
  /** The runs of each group in the range; `undefined` until a list of the range has loaded. */
  verdictTotals?: TrailListResponse['verdictTotals'];
  /** The range holds more runs than the server scans, so the panels list only the newest. */
  truncated: boolean;
}

/**
 * The totals every list response of a verdict carries, read from the query cache: the newest list
 * of the range, whatever its group or page, tells the runs of all three groups. A collapsed panel
 * that has made no request of its own still gets its count, and the cache key holds the range, so
 * the totals of another range are never shown.
 */
export const useTrailRunTotals = (range: TrailRange): TrailRunTotals => {
  const queryCache = useQueryClient().getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => queryCache.subscribe(onChange),
    [queryCache]
  );
  const getSnapshot = useCallback((): TrailListResponse | undefined => {
    let newest: { at: number; response: TrailListResponse } | undefined;
    queryCache
      .findAll({ queryKey: [...queryKeys.trails.all, 'list', range] })
      .forEach(({ state: { data, dataUpdatedAt } }) => {
        const response = data as TrailListResponse | undefined;
        if (response?.verdictTotals && (!newest || dataUpdatedAt > newest.at)) {
          newest = { at: dataUpdatedAt, response };
        }
      });
    return newest?.response;
  }, [queryCache, range]);

  const response = useSyncExternalStore(subscribe, getSnapshot);

  return useMemo(
    () => ({ verdictTotals: response?.verdictTotals, truncated: response?.truncated === true }),
    [response]
  );
};
