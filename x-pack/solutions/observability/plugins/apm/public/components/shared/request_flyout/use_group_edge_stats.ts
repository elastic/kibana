/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceMapGroupEdgeResponse } from '@kbn/apm-api-shared';
import { useMemo } from 'react';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import { getEdgeId } from '../../../../common/service_map/utils';
import { FETCH_STATUS, isPending } from '../../../hooks/use_fetcher';
import { buildGroupEdgeRequest, type GroupEdgeRow } from './group_edge_rows';
import { useRequestFlyoutFetcher } from './use_request_flyout_fetcher';

interface GroupEdgeStatsOptions {
  connections: ServiceGroupConnection[];
  environment: string;
  start: string;
  end: string;
}

function toRow(
  connection: ServiceGroupConnection,
  stat: { calls: number; throughput: number; failureRate: number | null } | undefined
): GroupEdgeRow {
  return {
    source: connection.source,
    target: connection.target,
    sourceLabel: connection.sourceLabel,
    targetLabel: connection.targetLabel,
    calls: stat?.calls ?? 0,
    throughput: stat ? stat.throughput : null,
    failureRate: stat ? stat.failureRate : null,
    connection,
  };
}

/**
 * Stats for one direction of a group edge. Search, the failing filter and paging
 * stay on the client; this only loads the covered rows and their summary.
 */
export function useGroupEdgeStats({ connections, environment, start, end }: GroupEdgeStatsOptions) {
  const request = useMemo(() => buildGroupEdgeRequest(connections), [connections]);
  const { data, status } = useRequestFlyoutFetcher(
    (callApmApi) => {
      if (request.connections.length === 0) {
        return;
      }
      return callApmApi('POST /internal/apm/service-map/group_edge', {
        params: {
          query: { environment, start, end },
          body: { connections: request.connections },
        },
      });
    },
    [request, environment, start, end],
    { preservePreviousData: false }
  );

  const isLoading = request.connections.length > 0 && isPending(status);
  const hasError = status === FETCH_STATUS.FAILURE;

  const rows = useMemo(() => {
    const response = data as ServiceMapGroupEdgeResponse | undefined;
    const withinCap = connections.slice(0, connections.length - request.omitted);
    if (!response) {
      return withinCap.map((connection) => toRow(connection, undefined));
    }
    const statsById = new Map(
      response.stats.map((stat) => [getEdgeId(stat.source, stat.target), stat])
    );
    const requestedIds = new Set(
      request.connections.map((connection) => getEdgeId(connection.source, connection.target))
    );
    return withinCap.flatMap((connection) => {
      const id = getEdgeId(connection.source, connection.target);
      if (requestedIds.has(id) && !statsById.has(id)) {
        return [];
      }
      return [toRow(connection, statsById.get(id))];
    });
  }, [connections, data, request]);

  return {
    rows,
    summary: data?.summary,
    isLoading,
    hasError,
    partial:
      data != null && (request.omitted > 0 || request.resourcesTruncated || data.partial === true),
    coveredConnections: data ? rows.length : undefined,
    totalConnections: connections.length,
  };
}
