/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertStatus } from '@kbn/rule-data-utils';
import { ALERT_STATUS_ACTIVE } from '@kbn/rule-data-utils';
import type { ML_ANOMALY_SEVERITY } from '@kbn/ml-anomaly-utils/anomaly_severity';
import type { Node } from '@xyflow/react';
import { getSeverity } from '../../../../common/anomaly_detection';
import type { SloStatus } from '../../../../common/service_inventory';
import type {
  ServiceGroupNodeData,
  ServiceMapEdge as ServiceMapEdgeType,
  ServiceMapNode,
  ServiceNodeData,
} from '../../../../common/service_map';
import {
  getServiceGroupAriaLabel,
  getServiceGroupBoxAriaLabel,
  isServiceGroupBoxNode,
  isServiceGroupNode,
  isServiceNode,
  isServiceNodeData,
} from '../../../../common/service_map';

/**
 * Connection-based filter values.
 * - `orphaned`: show only nodes with 0 edges (no connections at all).
 * - `connected`: show only nodes with ≥1 edge.
 * Calls between the members of a group count. A closed group matches when any of its members does.
 */
export type ConnectionFilter = 'orphaned' | 'connected';

export interface ServiceMapViewFilters {
  /** Empty = show all alert statuses. If non-empty, service must have ≥1 alert in any selected status. */
  alertStatusFilter: AlertStatus[];
  sloStatusFilter: SloStatus[];
  /** Empty = show all. If non-empty, service must match at least one selected connection filter (OR). */
  connectionFilter: ConnectionFilter[];
  /** Empty = show all. If non-empty, service ML severity (from anomaly score) must match one of the selected bands. */
  anomalySeverityFilter: ML_ANOMALY_SEVERITY[];
}

export const DEFAULT_SERVICE_MAP_VIEW_FILTERS: ServiceMapViewFilters = {
  alertStatusFilter: [],
  sloStatusFilter: [],
  connectionFilter: [],
  anomalySeverityFilter: [],
};

/**
 * Badge fields a service and a closed group both carry. Filters read only these,
 * so a group is not treated as a service.
 */
type ServiceMapFilterNodeData = Pick<
  ServiceNodeData,
  'alertsCount' | 'alertsByStatus' | 'sloStatus' | 'serviceAnomalyStats'
>;

/**
 * Builds a Set of node IDs that appear on at least one edge (as source or target). Calls between
 * the members of an open group count, as they are drawn: a service that calls its group is not
 * without dependencies. A closed group is not read from here but from the members it holds.
 */
export function buildConnectedNodeIdSet(edges: ServiceMapEdgeType[]): Set<string> {
  const connected = new Set<string>();
  for (const edge of edges) {
    connected.add(edge.source);
    connected.add(edge.target);
  }
  return connected;
}

/**
 * SLO bucket for map filters and option counts: `undefined` or `noSLOs` (no SLO summary on the node)
 * is treated as **`noData`** so tallies and combo options stay aligned with `SloStatus`.
 */
export function getNormalizedSloStatusForMapFilters(data: ServiceMapFilterNodeData): SloStatus {
  const raw = data.sloStatus;
  if (raw === undefined || raw === 'noSLOs') {
    return 'noData';
  }
  return raw;
}

/** Alert count for a status on one service (used by filters and filter-option counts). */
export function getServiceNodeAlertCountForStatus(
  data: ServiceMapFilterNodeData,
  status: AlertStatus
): number {
  const fromBreakdown = data.alertsByStatus?.[status];
  if (fromBreakdown !== undefined) {
    return fromBreakdown;
  }
  if (status === ALERT_STATUS_ACTIVE && data.alertsCount !== undefined) {
    return data.alertsCount;
  }
  return 0;
}

function matchesConnectionFilter(isConnected: boolean, filter: ConnectionFilter): boolean {
  switch (filter) {
    case 'orphaned':
      return !isConnected;
    case 'connected':
      return isConnected;
  }
}

/** ML severity band for map filters, derived from the same score → severity rules as service inventory. */
export function getMlSeverityForServiceMapNode(
  data: ServiceMapFilterNodeData
): ML_ANOMALY_SEVERITY {
  return getSeverity(data.serviceAnomalyStats?.anomalyScore);
}

function matchesConnectionFilters(isConnected: boolean, filters: ServiceMapViewFilters): boolean {
  return (
    filters.connectionFilter.length === 0 ||
    filters.connectionFilter.some((f) => matchesConnectionFilter(isConnected, f))
  );
}

function matchesBadgeFilters(
  data: ServiceMapFilterNodeData,
  filters: ServiceMapViewFilters
): boolean {
  if (filters.alertStatusFilter.length > 0) {
    const matchesAny = filters.alertStatusFilter.some(
      (status) => getServiceNodeAlertCountForStatus(data, status) > 0
    );
    if (!matchesAny) {
      return false;
    }
  }

  if (filters.sloStatusFilter.length > 0) {
    const slo = getNormalizedSloStatusForMapFilters(data);
    if (!filters.sloStatusFilter.includes(slo)) {
      return false;
    }
  }

  if (filters.anomalySeverityFilter.length > 0) {
    const severity = getMlSeverityForServiceMapNode(data);
    if (!filters.anomalySeverityFilter.includes(severity)) {
      return false;
    }
  }

  return true;
}

function serviceMatchesFilters(
  data: ServiceMapFilterNodeData,
  isConnected: boolean,
  filters: ServiceMapViewFilters
): boolean {
  return matchesConnectionFilters(isConnected, filters) && matchesBadgeFilters(data, filters);
}

/**
 * How many members of a closed group match the connection filter, or 0 when the group does not
 * match the alert, SLO and anomaly filters. Those are read from the roll-up of the group, as for a
 * service. The group is shown when the count is above 0. A group made before its members were kept
 * is read as one service, from its own edges: it counts as all its members, or none.
 */
function countMatchingGroupMembers(
  node: Node<ServiceGroupNodeData>,
  connectedIds: Set<string>,
  filters: ServiceMapViewFilters
): number {
  if (!matchesBadgeFilters(node.data, filters)) {
    return 0;
  }
  const { memberFilterData, memberCount } = node.data;
  if (!memberFilterData) {
    return matchesConnectionFilters(connectedIds.has(node.id), filters) ? memberCount : 0;
  }
  return memberFilterData.filter(({ isConnected }) =>
    matchesConnectionFilters(isConnected, filters)
  ).length;
}

/**
 * Sets how many members of a group match the filters when they hide some, and clears it when
 * they do not, as a group keeps what a previous pass left on it.
 */
function withMatchedMemberCount(
  node: ServiceMapNode,
  matchedCount: number | undefined
): ServiceMapNode {
  if (!isServiceGroupNode(node) && !isServiceGroupBoxNode(node)) {
    return node;
  }
  const { label, memberCount } = node.data;
  const isFiltered = matchedCount !== undefined && matchedCount < memberCount;
  if (!isFiltered && node.data.matchedMemberCount === undefined) {
    return node;
  }
  const matchedMemberCount = isFiltered ? matchedCount : undefined;
  // `ariaLabel` of the node is what React Flow puts on the element that takes the focus.
  const getAriaLabel = isServiceGroupBoxNode(node)
    ? getServiceGroupBoxAriaLabel
    : getServiceGroupAriaLabel;
  return {
    ...node,
    ariaLabel: getAriaLabel({ groupName: label, memberCount, matchedCount: matchedMemberCount }),
    data: { ...node.data, matchedMemberCount },
  };
}

/**
 * Applies client-side visibility for service map nodes and edges. Services must match all active
 * filters. A closed service group is shown when its roll-up matches the alert, SLO and anomaly
 * filters and any of its members matches the connection filter, and says how many do. Dependency and resource-group nodes are shown when connected to any visible node;
 * non-matching services/groups are never pulled in through dependencies. The box of an open group
 * is shown when any of its members is, and says how many are.
 */
export function applyServiceMapVisibility(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdgeType[],
  filters: ServiceMapViewFilters
): { nodes: ServiceMapNode[]; edges: ServiceMapEdgeType[] } {
  const visibleIds = new Set<string>();
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const));
  const connectedIds = buildConnectedNodeIdSet(edges);
  const matchedMemberCountByGroupId = new Map<string, number>();

  for (const node of nodes) {
    if (isServiceNodeData(node.data)) {
      if (serviceMatchesFilters(node.data, connectedIds.has(node.id), filters)) {
        visibleIds.add(node.id);
      }
    } else if (isServiceGroupNode(node)) {
      const matchedCount = countMatchingGroupMembers(node, connectedIds, filters);
      if (matchedCount > 0) {
        visibleIds.add(node.id);
        matchedMemberCountByGroupId.set(node.id, matchedCount);
      }
    }
  }

  const adjacency = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    let na = adjacency.get(a);
    if (!na) {
      na = [];
      adjacency.set(a, na);
    }
    na.push(b);
  };
  for (const edge of edges) {
    link(edge.source, edge.target);
    link(edge.target, edge.source);
  }

  const queue = [...visibleIds];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const neighborId of adjacency.get(id) ?? []) {
      if (visibleIds.has(neighborId)) {
        continue;
      }
      const neighbor = nodeById.get(neighborId);
      // Only pull in dependencies / resource groups — never other services or service groups.
      if (!neighbor || isServiceNode(neighbor) || isServiceGroupNode(neighbor)) {
        continue;
      }
      visibleIds.add(neighborId);
      queue.push(neighborId);
    }
  }

  // The box of an open group has no edges of its own: it stays while any of its members does.
  for (const node of nodes) {
    if (node.parentId && visibleIds.has(node.id)) {
      visibleIds.add(node.parentId);
      matchedMemberCountByGroupId.set(
        node.parentId,
        (matchedMemberCountByGroupId.get(node.parentId) ?? 0) + 1
      );
    }
  }

  return {
    nodes: nodes.map((node) =>
      withMatchedMemberCount(
        { ...node, hidden: !visibleIds.has(node.id) },
        matchedMemberCountByGroupId.get(node.id)
      )
    ),
    edges: edges.map((edge) => ({
      ...edge,
      hidden: !visibleIds.has(edge.source) || !visibleIds.has(edge.target),
    })),
  };
}
