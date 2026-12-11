/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import type { Indicator } from '../../../../common/threat_intelligence/types/indicator';
import { useKibana } from '../../../common/lib/kibana';
import { createFetchIndicatorById } from '../../../cases/attachments/indicator/services/fetch_indicator_by_id';

export interface UseRestoreIocIndicatorParams {
  /** `_id` of the indicator document, from the `ioc` URL descriptor. */
  indicatorId: string;
  /** `_index` of the indicator document, from the `ioc` URL descriptor. */
  indicatorIndex: string;
  /** Skips the fetch (no `ioc` descriptor in the URL). */
  skip: boolean;
}

export interface UseRestoreIocIndicatorResult {
  /** `true` once the fetch has resolved (found, not found or failed), or when it is skipped. */
  isSettled: boolean;
  /** The fetched indicator, `undefined` when it was not found or the fetch failed. */
  indicator: Indicator | undefined;
}

/**
 * Fetches the indicator an `ioc` URL descriptor points to, so the restore can reopen the IOC flyout.
 *
 * The fetch goes through the threat intelligence search strategy, like the Intelligence page grid
 * does: that strategy adds the `threat.indicator.name` / `threat.indicator.name_origin` runtime
 * mappings, which no data view defines. A plain document search (e.g. `useEsDocSearch` against the
 * default Security data view) returns the indicator without them, and the flyout shows an empty
 * name. The search is scoped to the descriptor's index only, so it does not depend on the threat
 * intelligence indices being part of any data view either.
 */
export const useRestoreIocIndicator = ({
  indicatorId,
  indicatorIndex,
  skip,
}: UseRestoreIocIndicatorParams): UseRestoreIocIndicatorResult => {
  const {
    services: {
      data: { search: searchService },
    },
  } = useKibana();

  const fetchIndicatorById = useMemo(
    () => createFetchIndicatorById({ searchService }),
    [searchService]
  );

  const shouldFetch = !skip && !!indicatorId && !!indicatorIndex;
  const [result, setResult] = useState<UseRestoreIocIndicatorResult>({
    isSettled: !shouldFetch,
    indicator: undefined,
  });

  useEffect(() => {
    if (!shouldFetch) {
      setResult({ isSettled: true, indicator: undefined });
      return;
    }

    const abortController = new AbortController();
    setResult({ isSettled: false, indicator: undefined });

    fetchIndicatorById({ indicatorId, indicatorIndex }, abortController.signal)
      .then((indicator) => {
        if (!abortController.signal.aborted) setResult({ isSettled: true, indicator });
      })
      .catch(() => {
        // The search service already surfaces the error in a toast.
        if (!abortController.signal.aborted) setResult({ isSettled: true, indicator: undefined });
      });

    return () => abortController.abort();
  }, [fetchIndicatorById, indicatorId, indicatorIndex, shouldFetch]);

  return result;
};
