/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SourceStatsView } from '../../../../../services/unit_stats_client/types';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import { shouldFlagSourceFailures } from '../../../../streams_layout/sources/source_failures';
import type { SourceType } from '../../../../streams_layout/sources/types';

export type SourceFlowStatus = 'live' | 'rejecting' | 'waiting' | 'unknown';

/**
 * The source types that report metrics. They are the managed sources, served by the ingest
 * collector. A direct source posts to an Elasticsearch endpoint, so it never reaches the collector
 * and has no metrics.
 */
export const SOURCE_TYPES_WITH_STATS: ReadonlyArray<SourceType> = [
  'otlp',
  'async_bulk',
  'prometheus_remote_write',
];

/**
 * - `live`: the accepted rate is above 0.
 * - `rejecting`: no item accepted, and some of its requests failed, such as refused credentials.
 *   A client that closed the connection (499) does not count. The source is not idle, so it does
 *   not say that it waits for data.
 * - `waiting`: the result has no data, or the accepted rate is `null` or 0 and no request failed
 *   other than by a client that closed the connection.
 * - `unknown`: nothing is known yet, or the request failed. A result that loaded only in part,
 *   because one of the source queries failed, and is neither live nor rejecting, is `unknown` too.
 *   The node shows no status, so a load or a failure never claims that the source is waiting for
 *   data.
 *
 * The rate is an average over the whole window, so `live` means data arrived within the window,
 * not right now. The rate counts only accepted items, so a source whose requests are all refused is
 * `rejecting`, not `waiting`. A stale value keeps its last status, except a partial one, which is
 * `unknown`.
 */
export const getSourceFlowStatus = (
  entry: StatsEntry<SourceStatsView> | undefined
): SourceFlowStatus => {
  if (!entry) return 'unknown';

  switch (entry.status) {
    case 'noData':
      return 'waiting';
    case 'ready':
    case 'stale': {
      if (!entry.stats) return 'unknown';
      const { acceptedRate, requests } = entry.stats;
      if (acceptedRate !== null && acceptedRate > 0) return 'live';
      if (shouldFlagSourceFailures(requests.failed)) return 'rejecting';
      return entry.error ? 'unknown' : 'waiting';
    }
    case 'loading':
    case 'error':
    default:
      return 'unknown';
  }
};
