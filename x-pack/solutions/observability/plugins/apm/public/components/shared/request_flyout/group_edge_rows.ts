/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_GROUP_EDGE_CONNECTIONS,
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
  MAX_SERVICE_NAME_LENGTH,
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
  /** Connections left out because the list or the request body is past the cap. */
  omitted: number;
  resourcesTruncated: boolean;
}

/** Kibana's default `server.maxPayload`. A larger body is rejected with 413. */
const MAX_GROUP_EDGE_BODY_BYTES = 1024 * 1024;

/** The connections the stats route is asked for, trimmed to the route's caps and the payload limit. */
export function buildGroupEdgeRequest(connections: ServiceGroupConnection[]): GroupEdgeRequest {
  const limited = connections.slice(0, MAX_GROUP_EDGE_CONNECTIONS);
  let resourcesTruncated = false;
  const requested: GroupEdgeRequestConnection[] = [];
  let included = limited.length;

  for (let index = 0; index < limited.length; index++) {
    const connection = limited[index];
    const serviceName = groupEdgeServiceName(connection);
    if (!serviceName) {
      continue;
    }
    // The route rejects a longer node id. Leave the connection out instead of failing the request.
    if (
      serviceName.length > MAX_SERVICE_NAME_LENGTH ||
      connection.source.length > MAX_SERVICE_NAME_LENGTH ||
      connection.target.length > MAX_SERVICE_NAME_LENGTH
    ) {
      resourcesTruncated = true;
      continue;
    }
    const resources = groupEdgeConnectionResources(connection);
    if (resources.length > MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION) {
      resourcesTruncated = true;
    }
    const entry: GroupEdgeRequestConnection = {
      source: connection.source,
      target: connection.target,
      serviceName,
      resources: resources.slice(0, MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION),
    };
    const bodyBytes = new TextEncoder().encode(
      JSON.stringify({ connections: [...requested, entry] })
    ).length;
    if (bodyBytes > MAX_GROUP_EDGE_BODY_BYTES) {
      included = index;
      break;
    }
    requested.push(entry);
  }

  return {
    connections: requested,
    omitted: connections.length - included,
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
