/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import {
  API_VERSIONS,
  ALERTZERO_TRAILS_SUMMARY_URL,
  ALERTZERO_TRAILS_URL,
  buildTrailAlertUrl,
  buildTrailBatchUrl,
} from '@kbn/alertzero-common';
import type {
  TrailListResponse,
  TrailRange,
  TrailResolution,
  TrailRunGroup,
  TrailSummary,
} from '@kbn/alertzero-common';
import { getExecutionStatusKind, isPendingStatus } from '../pages/trails/trail_status';
import { retryOnTransientError } from './retry_on_transient_error';
import { queryKeys } from '../query_keys';

interface UseTrailsParams {
  range: TrailRange;
  /** Lists only the runs of this group; the response then also carries the totals per group. */
  verdict?: TrailRunGroup;
  page: number;
  perPage: number;
  /** `false` makes no request (a collapsed panel). Defaults to `true`. */
  enabled?: boolean;
}

/** How often a list or trail that still has work in progress is read again. */
const TRAIL_POLL_INTERVAL_MS = 10_000;

/** True while a node of the trail is running or not created yet: the trail will still change. */
const hasPendingNode = (resolution?: TrailResolution): boolean =>
  resolution?.kind === 'trail' &&
  resolution.trail.nodes.some(({ status }) => isPendingStatus(status));

/** True while a run of the page is still executing. */
const hasRunningRow = (response?: TrailListResponse): boolean =>
  response?.items.some(({ status }) => getExecutionStatusKind(status) === 'in_progress') ?? false;

/** The refetch interval of a query: it polls while `isUnsettled` holds and stops when it does not. */
const pollWhile =
  <TData>(isUnsettled: (data?: TData) => boolean) =>
  (data?: TData): number | false =>
    isUnsettled(data) ? TRAIL_POLL_INTERVAL_MS : false;

export const useTrails = ({ range, verdict, page, perPage, enabled = true }: UseTrailsParams) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.trails.list(range, page, perPage, verdict),
    queryFn: async (): Promise<TrailListResponse> =>
      services.http!.get<TrailListResponse>(ALERTZERO_TRAILS_URL, {
        version: API_VERSIONS.internal.v1,
        query: { range, page, perPage, ...(verdict ? { verdict } : {}) },
      }),
    enabled,
    // Paging keeps the current rows on screen until the next page arrives.
    keepPreviousData: true,
    // A running row finishes by itself; read the page again until none is running.
    refetchInterval: pollWhile(hasRunningRow),
    retry: retryOnTransientError,
  });
};

export const useTrailSummary = (range: TrailRange) => {
  const { services } = useKibana();

  return useQuery({
    queryKey: queryKeys.trails.summary(range),
    queryFn: async (): Promise<TrailSummary> =>
      services.http!.get<TrailSummary>(ALERTZERO_TRAILS_SUMMARY_URL, {
        version: API_VERSIONS.internal.v1,
        query: { range },
      }),
    retry: retryOnTransientError,
  });
};

export const useTrailByBatch = (batchExecutionId?: string, focusAlertId?: string) => {
  const { services } = useKibana();

  return useQuery<TrailResolution, Error>({
    queryKey: queryKeys.trails.byBatch(batchExecutionId, focusAlertId),
    queryFn: async (): Promise<TrailResolution> => {
      if (!batchExecutionId) {
        throw new Error('batchExecutionId is required');
      }
      return services.http!.get<TrailResolution>(buildTrailBatchUrl(batchExecutionId), {
        version: API_VERSIONS.internal.v1,
        query: focusAlertId ? { focusAlertId } : {},
      });
    },
    enabled: Boolean(batchExecutionId),
    // An in-progress or not yet created node resolves by itself; read it again until it has.
    refetchInterval: pollWhile(hasPendingNode),
    retry: retryOnTransientError,
  });
};

export const useTrailByAlert = (alertId?: string) => {
  const { services } = useKibana();

  return useQuery<TrailResolution, Error>({
    queryKey: queryKeys.trails.byAlert(alertId),
    queryFn: async (): Promise<TrailResolution> => {
      if (!alertId) {
        throw new Error('alertId is required');
      }
      return services.http!.get<TrailResolution>(buildTrailAlertUrl(alertId), {
        version: API_VERSIONS.internal.v1,
      });
    },
    enabled: Boolean(alertId),
    // An in-progress or not yet created node resolves by itself; read it again until it has.
    refetchInterval: pollWhile(hasPendingNode),
    retry: retryOnTransientError,
  });
};
