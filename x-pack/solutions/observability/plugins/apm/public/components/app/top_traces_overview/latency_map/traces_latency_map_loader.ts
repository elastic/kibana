/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LatencyMapLoader } from '@kbn/trace-latency-map';
import type { APMClient } from '../../../../services/rest/create_call_apm_api';
import { NS_PER_US } from './latency_map_query';

/**
 * Loads the latency map from the APM server, which reads what the trace groups table reads:
 * the transaction metrics, or the transaction events where there are none. The time range
 * is the map's source; the environment and the query are the page's. With a service, the
 * map is of that service's transactions, of one type when given, instead of every trace.
 */
export const createTracesLatencyMapLoader = ({
  callApmApi,
  environment,
  kuery,
  serviceName,
  transactionType,
}: {
  callApmApi: APMClient;
  environment: string;
  kuery: string;
  serviceName?: string;
  transactionType?: string;
}): LatencyMapLoader => {
  const service = serviceName
    ? { serviceName, ...(transactionType ? { transactionType } : {}) }
    : {};
  return {
    loadStats: async ({ timeRange: { from, to } }, { signal }) => {
      const { min, p90, p95, p99, max, count } = await callApmApi(
        'GET /internal/apm/traces/latency_map/stats',
        { signal, params: { query: { environment, kuery, start: from, end: to, ...service } } }
      );
      return {
        min: min * NS_PER_US,
        p90: p90 * NS_PER_US,
        p95: p95 * NS_PER_US,
        p99: p99 * NS_PER_US,
        max: max * NS_PER_US,
        spans: count,
      };
    },
    loadCells: async ({ timeRange: { from, to } }, { timeGrid, rowEdges }, { signal }) => {
      const { fromMs, binMs, bins } = timeGrid;
      const { cells } = await callApmApi('POST /internal/apm/traces/latency_map/cells', {
        signal,
        params: {
          body: {
            environment,
            kuery,
            start: from,
            end: to,
            ...service,
            fromMs,
            binMs,
            bins,
            rowEdges: rowEdges.map((edge) => edge / NS_PER_US),
          },
        },
      });
      return cells.map(({ xi, yi, count, failed }) => ({ xi, yi, spans: count, failed }));
    },
  };
};
