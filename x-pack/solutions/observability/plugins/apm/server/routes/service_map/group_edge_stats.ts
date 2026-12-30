/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  GroupEdgeConnectionStats,
  GroupEdgeSummary,
  ServiceMapGroupEdgeResponse,
} from '@kbn/apm-api-shared';

/** Resources and service/resource pairs read in one composite page. */
export const MAX_GROUP_EDGE_RESOURCES = 2000;

export interface GroupEdgeConnectionInput {
  source: string;
  target: string;
  serviceName: string;
  resources: string[];
}

/** One service-destination metric bucket, already summed over the range. */
export interface GroupEdgeCallBucket {
  serviceName: string;
  resource: string;
  calls: number;
  successfulCalls: number;
  knownOutcomeCalls: number;
}

export interface SelectedGroupEdgeConnections {
  connections: GroupEdgeConnectionInput[];
  partial: boolean;
  totalConnections: number;
}

/**
 * Stops once another connection would pass {@link MAX_GROUP_EDGE_RESOURCES}
 * distinct resources, or that many service and resource pairs. One composite
 * page is that size, so a connection left out here was not queried.
 */
export function selectGroupEdgeConnections(
  connections: GroupEdgeConnectionInput[]
): SelectedGroupEdgeConnections {
  const seenResources = new Set<string>();
  const selected: GroupEdgeConnectionInput[] = [];
  let pairs = 0;

  for (const connection of connections) {
    const added = connection.resources.filter((resource) => !seenResources.has(resource));
    if (
      seenResources.size + added.length > MAX_GROUP_EDGE_RESOURCES ||
      pairs + connection.resources.length > MAX_GROUP_EDGE_RESOURCES
    ) {
      return { connections: selected, partial: true, totalConnections: connections.length };
    }
    for (const resource of added) {
      seenResources.add(resource);
    }
    pairs += connection.resources.length;
    selected.push(connection);
  }

  return { connections: selected, partial: false, totalConnections: connections.length };
}

function callsPerMinute(calls: number, start: number, end: number): number {
  const minutes = (end - start) / 1000 / 60;
  if (minutes <= 0) {
    return 0;
  }
  return calls / minutes;
}

function failureRate(successfulCalls: number, knownOutcomeCalls: number): number | null {
  if (knownOutcomeCalls <= 0) {
    return null;
  }
  return Math.max(0, knownOutcomeCalls - successfulCalls) / knownOutcomeCalls;
}

/**
 * Attributes each service and resource bucket to the first connection of that
 * service whose resources include it, then builds the summary from those rows.
 */
export function buildGroupEdgeStats({
  connections,
  buckets,
  start,
  end,
  totalConnections,
  partial,
}: {
  connections: GroupEdgeConnectionInput[];
  buckets: GroupEdgeCallBucket[];
  start: number;
  end: number;
  totalConnections: number;
  partial: boolean;
}): ServiceMapGroupEdgeResponse {
  const ownerByService = new Map<string, Map<string, number>>();
  connections.forEach((connection, index) => {
    let owners = ownerByService.get(connection.serviceName);
    if (!owners) {
      owners = new Map();
      ownerByService.set(connection.serviceName, owners);
    }
    for (const resource of connection.resources) {
      if (!owners.has(resource)) {
        owners.set(resource, index);
      }
    }
  });

  const totals = connections.map(() => ({ calls: 0, successfulCalls: 0, knownOutcomeCalls: 0 }));
  for (const bucket of buckets) {
    const index = ownerByService.get(bucket.serviceName)?.get(bucket.resource);
    if (index === undefined) {
      continue;
    }
    const total = totals[index];
    total.calls += bucket.calls;
    total.successfulCalls += bucket.successfulCalls;
    total.knownOutcomeCalls += bucket.knownOutcomeCalls;
  }

  let calls = 0;
  let successfulCalls = 0;
  let knownOutcomeCalls = 0;
  const stats: GroupEdgeConnectionStats[] = connections.map((connection, index) => {
    const total = totals[index];
    calls += total.calls;
    successfulCalls += total.successfulCalls;
    knownOutcomeCalls += total.knownOutcomeCalls;
    return {
      source: connection.source,
      target: connection.target,
      calls: total.calls,
      throughput: callsPerMinute(total.calls, start, end),
      failureRate: failureRate(total.successfulCalls, total.knownOutcomeCalls),
    };
  });

  const summary: GroupEdgeSummary = {
    calls,
    sourceCount: new Set(connections.map((connection) => connection.source)).size,
    targetCount: new Set(connections.map((connection) => connection.target)).size,
    throughput: callsPerMinute(calls, start, end),
    failureRate: failureRate(successfulCalls, knownOutcomeCalls),
  };

  return {
    partial,
    totalConnections,
    coveredConnections: connections.length,
    summary,
    stats,
  };
}
