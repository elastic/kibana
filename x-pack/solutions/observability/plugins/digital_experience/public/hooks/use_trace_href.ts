/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { APM_APP_ID } from '@kbn/deeplinks-observability';
import { TRACE_TIME_MARGIN_MS } from '../../common/trace_time_margin';
import { traceSpansQuery } from '../../common/trace_esql';
import { useIndices } from './use_indices';
import { useKibanaServices } from './use_kibana_services';
import { useProjectRouting } from './use_project_routing';

interface TraceRequest {
  startTime: string;
  durationMs: number;
  /** Where the spans of its trace are, when APM can't open it. */
  traceIndices?: string | null;
  /** The remote cluster the request was read from, whose indices APM's trace link doesn't read. */
  cluster?: string;
}

/**
 * The range a trace is looked for in: around the request that made it, widened by
 * `TRACE_TIME_MARGIN_MS`; `undefined` for a start that is not a date.
 */
export const traceTimeRange = ({ startTime, durationMs }: TraceRequest) => {
  const startMs = Date.parse(startTime);
  return Number.isFinite(startMs)
    ? {
        from: new Date(startMs - TRACE_TIME_MARGIN_MS).toISOString(),
        to: new Date(startMs + durationMs + TRACE_TIME_MARGIN_MS).toISOString(),
      }
    : undefined;
};

/**
 * The link to a distributed trace in APM, around the time of the request that made it, or
 * `undefined` when the user can't open APM, so that a request's backend calls are a click away.
 *
 * Without a range, APM finds the root transaction over all time but falls back to its default
 * recent window when there is none, as for a browser trace with no instrumented backend, which is
 * empty for any session but a recent one. So the link carries the range of the request, widened by
 * `TRACE_TIME_MARGIN_MS`.
 */
export const useTraceHref = (): ((
  traceId: string | null,
  request: TraceRequest
) => string | undefined) => {
  const { application } = useKibanaServices();
  const canOpenApm = Boolean(application.capabilities[APM_APP_ID]?.show);

  return useCallback(
    (traceId, request) => {
      if (!traceId || !canOpenApm) {
        return undefined;
      }
      const timeRange = traceTimeRange(request);
      const range = timeRange
        ? `?${new URLSearchParams({ rangeFrom: timeRange.from, rangeTo: timeRange.to })}`
        : '';
      return application.getUrlForApp(APM_APP_ID, {
        path: `/link-to/trace/${encodeURIComponent(traceId)}${range}`,
      });
    },
    [application, canOpenApm]
  );
};

/**
 * The link to the spans of a trace in Discover, around the time of the request that made it, in the
 * indices its spans were counted in (or its remote cluster's), or `undefined` when the user can't
 * open Discover. It is where to read a trace APM can't open: APM lists a trace by its transactions,
 * the spans of an OpenTelemetry SDK have none, and it reads this cluster's indices only. Under
 * cross-project search it carries the space's routing, as the views read with it.
 */
export const useTraceDiscoverHref = (): ((
  traceId: string | null,
  request: TraceRequest
) => string | undefined) => {
  const { share, application } = useKibanaServices();
  const canOpenDiscover = Boolean(application.capabilities.discover_v2?.show);
  const locator = share.url.locators.get(DISCOVER_APP_LOCATOR);
  const { isCrossProjectSearch } = useIndices();
  const spaceRouting = useProjectRouting();
  const projectRouting = isCrossProjectSearch ? spaceRouting : undefined;

  return useCallback(
    (traceId, request) => {
      const timeRange = traceTimeRange(request);
      return traceId && timeRange && locator && canOpenDiscover
        ? locator.getRedirectUrl({
            query: {
              esql: traceSpansQuery(traceId, request.traceIndices, request.cluster, projectRouting),
            },
            timeRange,
          })
        : undefined;
    },
    [locator, canOpenDiscover, projectRouting]
  );
};
