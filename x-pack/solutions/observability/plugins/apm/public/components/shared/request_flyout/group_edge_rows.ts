/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_GROUP_EDGE_CONNECTIONS,
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
} from '@kbn/apm-api-shared';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import { SERVICE_NAME, SPAN_DESTINATION_SERVICE_RESOURCE } from '../../../../common/es_fields/apm';

export interface GroupEdgeRequestConnection {
  source: string;
  target: string;
  serviceName: string;
  resources: string[];
}

export interface GroupEdgeRow {
  source: string;
  target: string;
  sourceLabel: string;
  targetLabel: string;
  calls: number;
  /** Null until the stats have loaded. */
  throughput: number | null;
  failureRate: number | null;
  connection: ServiceGroupConnection;
}

/** Destination resources whose calls belong to this member connection. */
export function groupEdgeConnectionResources(connection: ServiceGroupConnection): string[] {
  if (connection.isGrouped && connection.groupedConnections?.length) {
    return connection.groupedConnections.map(
      (grouped) => grouped[SPAN_DESTINATION_SERVICE_RESOURCE] ?? grouped.label
    );
  }
  if (connection.resources?.length) {
    return connection.resources;
  }
  const target = connection.targetData;
  if (target && SPAN_DESTINATION_SERVICE_RESOURCE in target) {
    return [target[SPAN_DESTINATION_SERVICE_RESOURCE]];
  }
  return [];
}

export function groupEdgeServiceName(connection: ServiceGroupConnection): string | undefined {
  const source = connection.sourceData;
  if (source && SERVICE_NAME in source && source[SERVICE_NAME]) {
    return source[SERVICE_NAME];
  }
  // Resource grouping keeps the member id and drops sourceData.
  if (!source && connection.source) {
    return connection.source;
  }
  return undefined;
}

export interface GroupEdgeRequest {
  connections: GroupEdgeRequestConnection[];
  /** Connections left out because the list is past the cap. */
  omitted: number;
  resourcesTruncated: boolean;
}

/** The connections the stats route is asked for, trimmed to the route's caps. */
export function buildGroupEdgeRequest(connections: ServiceGroupConnection[]): GroupEdgeRequest {
  const limited = connections.slice(0, MAX_GROUP_EDGE_CONNECTIONS);
  let resourcesTruncated = false;
  const requested: GroupEdgeRequestConnection[] = [];

  for (const connection of limited) {
    const serviceName = groupEdgeServiceName(connection);
    if (!serviceName) {
      continue;
    }
    const resources = groupEdgeConnectionResources(connection);
    if (resources.length > MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION) {
      resourcesTruncated = true;
    }
    requested.push({
      source: connection.source,
      target: connection.target,
      serviceName,
      resources: resources.slice(0, MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION),
    });
  }

  return {
    connections: requested,
    omitted: connections.length - limited.length,
    resourcesTruncated,
  };
}

export function sortGroupEdgeRows(rows: GroupEdgeRow[]): GroupEdgeRow[] {
  return [...rows].sort((a, b) => {
    const rateA = a.failureRate ?? -1;
    const rateB = b.failureRate ?? -1;
    if (rateA !== rateB) {
      return rateB - rateA;
    }
    const throughputA = a.throughput ?? -1;
    const throughputB = b.throughput ?? -1;
    if (throughputA !== throughputB) {
      return throughputB - throughputA;
    }
    return a.sourceLabel.localeCompare(b.sourceLabel) || a.targetLabel.localeCompare(b.targetLabel);
  });
}

export function filterGroupEdgeRows(
  rows: GroupEdgeRow[],
  { search, failingOnly }: { search: string; failingOnly: boolean }
): GroupEdgeRow[] {
  const query = search.trim().toLowerCase();
  return rows.filter((row) => {
    if (failingOnly && !(row.failureRate != null && row.failureRate > 0)) {
      return false;
    }
    if (!query) {
      return true;
    }
    return (
      row.sourceLabel.toLowerCase().includes(query) || row.targetLabel.toLowerCase().includes(query)
    );
  });
}
