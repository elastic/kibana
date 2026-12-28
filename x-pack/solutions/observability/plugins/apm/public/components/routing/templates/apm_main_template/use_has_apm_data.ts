/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';
import { isFailure, isPending, useFetcher } from '../../../../hooks/use_fetcher';

// The template remounts on every page navigation, which resets useFetcher. Keeping the last answer
// avoids hiding the page content again while has_data is re-checked in the background.
let lastKnownHasApmData: boolean | undefined;

/**
 * Checks whether there is any APM data. `isCheckingApmData` is only true until the first answer.
 * `hasApmData` is undefined when we don't know: before the first answer, or after an error unless
 * the last answer was that there is data.
 */
export function useHasApmData(): { hasApmData?: boolean; isCheckingApmData: boolean } {
  const { data, status } = useFetcher((callApmApi) => {
    return callApmApi('GET /internal/apm/has_data');
  }, []);

  useEffect(() => {
    if (data) {
      lastKnownHasApmData = data.hasData;
    }
  }, [data]);

  // After an error, don't trust an old "no data" answer: data may have arrived since
  const lastAnswer = isFailure(status) && !lastKnownHasApmData ? undefined : lastKnownHasApmData;
  const hasApmData = data?.hasData ?? lastAnswer;

  return {
    hasApmData,
    isCheckingApmData: hasApmData === undefined && isPending(status),
  };
}
