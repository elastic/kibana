/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GroupEdgeConnectionStats, GroupEdgeSummary } from '@kbn/apm-api-shared';
import { useMemo } from 'react';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import { isFailure } from '../../../hooks/use_fetcher';
import { buildGroupEdgeRequest, type GroupEdgeRow } from './group_edge_rows';
import { useRequestFlyoutFetcher } from './use_request_flyout_fetcher';

interface GroupEdgeStatsOptions {
  connections: ServiceGroupConnection[];
  environment: string;
  start: string;
  end: string;
}

/** Totals of the connections the stats cover, with the services on each side of them. */
export interface GroupEdgeRowsSummary extends GroupEdgeSummary {
  sourceCount: number;
  targetCount: number;
}

export interface GroupEdgeStats {
  /** Every connection. The ones without stats have a null throughput and failure rate. */
  rows: GroupEdgeRow[];
  summary?: GroupEdgeRowsSummary;
  isLoading: boolean;
  hasError: boolean;
  /** The covered connections have calls the totals miss. */
  partial: boolean;
  coveredConnections: number;
}

const toRow = (
  connection: ServiceGroupConnection,
  stat: GroupEdgeConnectionStats | undefined
): GroupEdgeRow => ({
  source: connection.source,
  target: connection.target,
  sourceLabel: connection.sourceLabel,
  targetLabel: connection.targetLabel,
  throughput: stat?.throughput ?? null,
  failureRate: stat?.failureRate ?? null,
  connection,
});

/**
 * Stats for one direction of a group edge. Search, the failing filter and paging
 * stay on the client; this only loads the stats of the rows and their summary.
 */
export function useGroupEdgeStats({
  connections,
  environment,
  start,
  end,
}: GroupEdgeStatsOptions): GroupEdgeStats {
  const request = useMemo(() => buildGroupEdgeRequest(connections), [connections]);
  const hasRequest = request.connections.length > 0;
  const { data, status } = useRequestFlyoutFetcher(
    (callApmApi) => {
      if (!hasRequest) {
        return;
      }
      return callApmApi('POST /internal/apm/service-map/group_edge', {
        params: {
          query: { environment, start, end },
          body: { connections: request.connections },
        },
      }).then((response) => ({ request, response }));
    },
    [request, hasRequest, environment, start, end],
    { preservePreviousData: false }
  );

  // The stats refer to connections by position, so a response only fits the request it answers.
  // `useFetcher` keeps the last one until the next request starts, or for good when none does.
  const response = data?.request === request ? data.response : undefined;
  const hasError = hasRequest && isFailure(status);

  const { rows, sourceCount, targetCount } = useMemo(() => {
    const statsByPosition = new Map(
      response?.stats.map((stat) => [request.positions[stat.index], stat])
    );
    const covered = connections.filter((_, position) => statsByPosition.has(position));
    return {
      rows: connections.map((connection, position) =>
        toRow(connection, statsByPosition.get(position))
      ),
      sourceCount: new Set(covered.map(({ source }) => source)).size,
      targetCount: new Set(covered.map(({ target }) => target)).size,
    };
  }, [connections, request, response]);

  const coveredConnections = response?.stats.length ?? 0;

  return {
    rows,
    summary:
      response && coveredConnections > 0
        ? { ...response.summary, sourceCount, targetCount }
        : undefined,
    isLoading: hasRequest && !response && !hasError,
    hasError,
    partial: response !== undefined && (request.resourcesTruncated || response.partial),
    coveredConnections,
  };
}
