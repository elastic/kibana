/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_GROUP_EDGE_CONNECTIONS,
  MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION,
  MAX_RESOURCE_LENGTH,
  MAX_SERVICE_NAME_LENGTH,
} from '@kbn/apm-api-shared';
import type { ServiceGroupConnection } from '../../../../common/service_map';
import { SERVICE_NAME, SPAN_DESTINATION_SERVICE_RESOURCE } from '../../../../common/es_fields/apm';

export interface GroupEdgeRequestConnection {
  serviceName: string;
  resources: string[];
}

export interface GroupEdgeRow {
  source: string;
  target: string;
  sourceLabel: string;
  targetLabel: string;
  /** Null while the stats load, and for a connection they do not cover. */
  throughput: number | null;
  failureRate: number | null;
  connection: ServiceGroupConnection;
}

function connectionResources(connection: ServiceGroupConnection): string[] {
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

/**
 * Destination resources whose calls belong to this member connection. The routes reject the whole
 * request for one empty or over-long resource, so those are left out.
 */
export function groupEdgeConnectionResources(connection: ServiceGroupConnection): {
  resources: string[];
  /** Some resources were left out. */
  dropped: boolean;
} {
  const all = [...new Set(connectionResources(connection))];
  const resources = all.filter(
    (resource) => resource.length > 0 && resource.length <= MAX_RESOURCE_LENGTH
  );
  return { resources, dropped: resources.length < all.length };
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
  /** Where each requested connection is in the list it was built from. */
  positions: number[];
  /** Resources of a requested connection were left out, so its totals can miss calls. */
  resourcesTruncated: boolean;
}

/** Kibana's default `server.maxPayload`. A larger body is rejected with 413. */
const MAX_GROUP_EDGE_BODY_BYTES = 1024 * 1024;

/**
 * The connections the stats route is asked for, trimmed to the route's caps and the payload limit.
 * A connection without a usable service name or resource cannot be measured and is left out.
 */
export function buildGroupEdgeRequest(connections: ServiceGroupConnection[]): GroupEdgeRequest {
  const encoder = new TextEncoder();
  const byteLength = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

  const requested: GroupEdgeRequestConnection[] = [];
  const positions: number[] = [];
  let resourcesTruncated = false;
  let bodyBytes = byteLength({ connections: [] });

  for (const [position, connection] of connections.entries()) {
    if (requested.length === MAX_GROUP_EDGE_CONNECTIONS) {
      break;
    }
    const serviceName = groupEdgeServiceName(connection);
    const { resources, dropped } = groupEdgeConnectionResources(connection);
    if (!serviceName || serviceName.length > MAX_SERVICE_NAME_LENGTH || resources.length === 0) {
      continue;
    }

    const entry: GroupEdgeRequestConnection = {
      serviceName,
      resources: resources.slice(0, MAX_GROUP_EDGE_RESOURCES_PER_CONNECTION),
    };
    // One more byte for the comma between entries.
    const entryBytes = byteLength(entry) + (requested.length > 0 ? 1 : 0);
    if (bodyBytes + entryBytes > MAX_GROUP_EDGE_BODY_BYTES) {
      break;
    }

    bodyBytes += entryBytes;
    requested.push(entry);
    positions.push(position);
    resourcesTruncated ||= dropped || entry.resources.length < resources.length;
  }

  return { connections: requested, positions, resourcesTruncated };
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
