/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AutoAbortedAPMClientV2 } from '@kbn/apm-api-shared';
import { useRef } from 'react';
import { useFetcher, type UseFetcherOptions } from '../../../hooks/use_fetcher';
import { usePopoverFetchOptions } from '../../app/service_map/popover/popover_fetch_options_context';

/** `useFetcher` compares this array by reference, so an unchanged list must keep its array. */
function useStableDeps(deps: readonly any[]): any[] {
  const stable = useRef<any[]>([...deps]);
  const previous = stable.current;
  if (
    previous.length !== deps.length ||
    previous.some((value, index) => !Object.is(value, deps[index]))
  ) {
    stable.current = [...deps];
  }
  return stable.current;
}

/** `useFetcher` honouring the host's toast preference (the AI Agent map asks for none). */
export function useRequestFlyoutFetcher<TReturn>(
  fn: (callApmApi: AutoAbortedAPMClientV2, signal: AbortSignal) => TReturn,
  fnDeps: any[],
  options?: UseFetcherOptions
) {
  const { showToastOnError } = usePopoverFetchOptions();
  const deps = useStableDeps(fnDeps);
  // The dependencies are the ones of the caller.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useFetcher(fn, deps, { showToastOnError, ...options });
}
