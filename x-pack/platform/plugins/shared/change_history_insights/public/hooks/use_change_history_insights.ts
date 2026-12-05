/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { HttpStart } from '@kbn/core-http-browser';
import type { ObjectInsightsResponse } from '../../common';
import { fetchObjectInsights } from '../api/insights_client';

export interface UseChangeHistoryInsightsParams {
  readonly http: HttpStart;
  readonly providerId: string;
  readonly objectId: string;
  readonly limit?: number;
}

export interface UseChangeHistoryInsightsResult {
  readonly data: ObjectInsightsResponse | undefined;
  readonly isLoading: boolean;
  readonly error: Error | undefined;
  readonly refetch: () => void;
}

interface State {
  readonly data: ObjectInsightsResponse | undefined;
  readonly isLoading: boolean;
  readonly error: Error | undefined;
}

const toLoadingStateForKey =
  ({ providerId, objectId }: { readonly providerId: string; readonly objectId: string }) =>
  ({ data }: State): State => ({
    data: data?.providerId === providerId && data.objectId === objectId ? data : undefined,
    isLoading: true,
    error: undefined,
  });

export const useChangeHistoryInsights = ({
  http,
  providerId,
  objectId,
  limit,
}: UseChangeHistoryInsightsParams): UseChangeHistoryInsightsResult => {
  const [state, setState] = useState<State>({
    data: undefined,
    isLoading: true,
    error: undefined,
  });
  const [fetchCount, setFetchCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState(toLoadingStateForKey({ providerId, objectId }));
    fetchObjectInsights(http, {
      providerId,
      objectId,
      limit,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ data, isLoading: false, error: undefined });
        }
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) {
          setState(({ data }) => ({ data, isLoading: false, error }));
        }
      });
    return () => controller.abort();
  }, [http, providerId, objectId, limit, fetchCount]);

  const refetch = useCallback(() => setFetchCount((count) => count + 1), []);

  return { ...state, refetch };
};
