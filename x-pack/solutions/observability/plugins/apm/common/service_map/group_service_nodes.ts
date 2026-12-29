/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertStatus } from '@kbn/rule-data-utils';
import { SLO_STATUS_PRIORITY } from '@kbn/apm-types';
import type {
  ServiceGroupConnection,
  ServiceGroupNodeData,
  ServiceGroupingSource,
  ServiceMapEdge,
  ServiceMapEdgeData,
  ServiceMapEdgeDirection,
  ServiceMapGrouping,
  ServiceMapGroup,
  ServiceMapNode,
  ServiceMapServiceStats,
  ServiceNodeData,
} from './types';
import { isServiceGroupNodeData, isServiceNodeData } from './types';
import { formatServiceGroupName } from './format_service_group_name';
import { isMessagingExitSpan } from './get_service_map_nodes';
import { getServiceGroupAriaLabel, getServiceGroupBoxAriaLabel } from './service_group_labels';
import { createEdgeMarker, getEdgeId } from './utils';
import { DEFAULT_EDGE_STYLE, GROUP_BOX_DRAG_HANDLE_CLASS_NAME } from './constants';

export interface GroupServiceNodesResult {
  nodes: ServiceMapNode[];
  edges: ServiceMapEdge[];
}

/**
 * Collapses services in groups of 2+ into closed service-group nodes for the selected
 * strategy (default: `serviceGrouping.automatic`). Groups of 1 stay as service nodes.
 * Dependencies and resource groups are unchanged. Missing grouping is a no-op.
 *
 * A group whose id is in `openGroupIds` is opened in place instead: a box node, followed by its
 * member services with `parentId` set to the box. Their edges are kept, so calls to and from
 * other nodes still end on the members, and calls between members are flagged `isIntraGroup`.
 * Ids that match no group of 2+ are ignored.
 */
export function groupServiceNodes(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[],
  serviceGrouping: ServiceMapGrouping | undefined,
  source?: ServiceGroupingSource,
  openGroupIds?: ReadonlySet<string>
): GroupServiceNodesResult {
  if (!serviceGrouping) {
    return { nodes, edges };
  }

  const strategySource = source ?? serviceGrouping.automatic;
  const strategy = serviceGrouping.strategies.find((s) => s.source === strategySource);
  if (!strategy) {
    return { nodes, edges };
  }

  // assignment[i] → group index for services[i]
  const membersByGroup: string[][] = strategy.groups.map(() => []);
  strategy.assignment.forEach((groupIndex, serviceIndex) => {
    const serviceName = serviceGrouping.services[serviceIndex];
    if (serviceName !== undefined && groupIndex >= 0 && groupIndex < membersByGroup.length) {
      membersByGroup[groupIndex].push(serviceName);
    }
  });

  const serviceNodesByName = new Map<string, ServiceMapNode>();
  for (const node of nodes) {
    if (isServiceNodeData(node.data)) {
      serviceNodesByName.set(node.data.label, node);
    }
  }

  // Edge endpoints may use node.id or data.label; map both to the closed group id, or for the
  // members of an open group, to their own id.
  const endpointToNodeId = new Map<string, string>();
  const groupNodes: ServiceMapNode[] = [];
  const collapsedServiceIds = new Set<string>();
  const openedServiceIds = new Set<string>();
  const openGroupIdByMemberId = new Map<string, string>();

  strategy.groups.forEach((group, groupIndex) => {
    const memberNodes = (membersByGroup[groupIndex] ?? [])
      .map((name) => serviceNodesByName.get(name))
      .filter((node): node is ServiceMapNode => node !== undefined);

    // Groups of 1 stay as ordinary service nodes
    if (memberNodes.length < 2) {
      return;
    }

    if (openGroupIds?.has(group.id)) {
      // A parent must come before its children in the node list
      groupNodes.push(
        createServiceGroupBoxNode(group, memberNodes, strategySource),
        // `extent` keeps a dragged member inside its box
        ...memberNodes.map((member) => ({
          ...member,
          parentId: group.id,
          extent: 'parent' as const,
        }))
      );
      for (const member of memberNodes) {
        openedServiceIds.add(member.id);
        openGroupIdByMemberId.set(member.id, group.id);
        endpointToNodeId.set(member.data.label, member.id);
      }
      return;
    }

    const groupNode = createServiceGroupNode(group, memberNodes, strategySource);
    groupNodes.push(groupNode);

    for (const member of memberNodes) {
      collapsedServiceIds.add(member.id);
      endpointToNodeId.set(member.id, groupNode.id);
      endpointToNodeId.set(member.data.label, groupNode.id);
    }
  });

  if (groupNodes.length === 0) {
    return { nodes, edges };
  }

  const nextNodes = [
    ...nodes.filter((node) => !collapsedServiceIds.has(node.id) && !openedServiceIds.has(node.id)),
    ...groupNodes,
  ];
  const labelById = new Map([...nodes, ...groupNodes].map((node) => [node.id, node.data.label]));
  const closedGroupIds = new Set(
    groupNodes.filter((node) => isServiceGroupNodeData(node.data)).map((node) => node.id)
  );
  const nextEdges = rewriteEdges(
    edges,
    (endpointId) => endpointToNodeId.get(endpointId) ?? endpointId,
    collapsedServiceIds,
    openGroupIdByMemberId,
    labelById,
    closedGroupIds
  );

  return { nodes: nextNodes, edges: nextEdges };
}

function createServiceGroupBoxNode(
  group: ServiceMapGroup,
  memberNodes: ServiceMapNode[],
  groupingSource: ServiceGroupingSource
): ServiceMapNode {
  const label = formatServiceGroupName(group);
  return {
    id: group.id,
    type: 'serviceGroupBox',
    position: { x: 0, y: 0 },
    // The box covers a large area: dragging on it should pan the map, so only its drag handle
    // moves the group, and the rest of the box lets the pointer through (the nodes of React Flow
    // take it unless their style says otherwise). The members can be dragged inside the box.
    dragHandle: `.${GROUP_BOX_DRAG_HANDLE_CLASS_NAME}`,
    style: { pointerEvents: 'none' },
    // React Flow moves a selected node that can be dragged with the arrow keys, which the map uses to
    // move between nodes. The box is only focused, never selected: it closes with its button or keys.
    selectable: false,
    // The name of the element that takes the focus, as React Flow only sets it from here.
    ariaLabel: getServiceGroupBoxAriaLabel({ groupName: label, memberCount: memberNodes.length }),
    data: {
      id: group.id,
      label,
      isService: false,
      isServiceGroupBox: true,
      groupKind: group.kind,
      groupingSource,
      memberServiceIds: memberNodes.map((node) => node.data.id),
      memberCount: memberNodes.length,
    },
  };
}

function createServiceGroupNode(
  group: ServiceMapGroup,
  memberNodes: ServiceMapNode[],
  groupingSource: ServiceGroupingSource
): ServiceMapNode {
  const members = memberNodes.map((node) => node.data as ServiceNodeData);
  const label = formatServiceGroupName(group);

  return {
    id: group.id,
    type: 'serviceGroup',
    position: { x: 0, y: 0 },
    // The name of the element that takes the focus, as React Flow only sets it from here.
    ariaLabel: getServiceGroupAriaLabel({ groupName: label, memberCount: members.length }),
    data: {
      id: group.id,
      label,
      isService: false,
      isServiceGroup: true,
      groupKind: group.kind,
      groupingSource,
      memberServiceIds: members.map((m) => m.id),
      memberCount: members.length,
      ...rollupMemberFields(members),
    },
  };
}

/** Merge member badges/stats onto the closed group (omit fields nobody had). */
function rollupMemberFields(
  members: ServiceNodeData[]
): Pick<
  ServiceGroupNodeData,
  'stats' | 'alertsCount' | 'alertsByStatus' | 'sloStatus' | 'sloCount' | 'serviceAnomalyStats'
> {
  const stats = rollupStats(members);
  const alertsCount = sumDefined(members.map((m) => m.alertsCount));
  const alertsByStatus = rollupAlertsByStatus(members);
  const { sloStatus, sloCount } = rollupSlo(members);
  const serviceAnomalyStats = highestAnomaly(members);

  return {
    ...(stats ? { stats } : {}),
    ...(alertsCount !== undefined ? { alertsCount } : {}),
    ...(alertsByStatus ? { alertsByStatus } : {}),
    ...(sloStatus !== undefined ? { sloStatus } : {}),
    ...(sloCount !== undefined ? { sloCount } : {}),
    ...(serviceAnomalyStats ? { serviceAnomalyStats } : {}),
  };
}

function rollupStats(members: ServiceNodeData[]): ServiceMapServiceStats | undefined {
  let throughput = 0;
  let requestCount = 0;
  let failedWeighted = 0;
  let failedWeight = 0;
  let worstLatency: number | null = null;
  let transactionType: string | undefined;
  // Request count of the member whose type we kept. Undefined until the first member with stats.
  let leadingRequestCount: number | undefined;
  let hasStats = false;

  for (const member of members) {
    const { stats } = member;
    if (!stats) {
      continue;
    }
    hasStats = true;
    // Sums include every member. The type is the one with the most requests, same as a
    // single service's main type. A tie keeps the earlier member.
    if (leadingRequestCount === undefined || stats.requestCount > leadingRequestCount) {
      leadingRequestCount = stats.requestCount;
      transactionType = stats.transactionType;
    }
    throughput += stats.throughput;
    requestCount += stats.requestCount;

    if (typeof stats.failedTransactionRate === 'number') {
      failedWeighted += stats.failedTransactionRate * stats.requestCount;
      failedWeight += stats.requestCount;
    }
    if (typeof stats.latency === 'number') {
      worstLatency = worstLatency === null ? stats.latency : Math.max(worstLatency, stats.latency);
    }
  }

  if (!hasStats || transactionType === undefined) {
    return undefined;
  }

  return {
    transactionType,
    throughput,
    requestCount,
    // Weighted by request count so busier members count more; null rates are skipped
    failedTransactionRate: failedWeight > 0 ? failedWeighted / failedWeight : null,
    latency: worstLatency,
  };
}

function sumDefined(values: Array<number | undefined>): number | undefined {
  let sum = 0;
  let sawValue = false;
  for (const value of values) {
    if (value === undefined) {
      continue;
    }
    sawValue = true;
    sum += value;
  }
  return sawValue ? sum : undefined;
}

function rollupAlertsByStatus(
  members: ServiceNodeData[]
): Partial<Record<AlertStatus, number>> | undefined {
  const merged: Partial<Record<AlertStatus, number>> = {};
  let hasAlertsByStatus = false;

  for (const member of members) {
    if (!member.alertsByStatus) {
      continue;
    }
    hasAlertsByStatus = true;
    for (const [status, count] of Object.entries(member.alertsByStatus) as Array<
      [AlertStatus, number]
    >) {
      merged[status] = (merged[status] ?? 0) + count;
    }
  }

  return hasAlertsByStatus ? merged : undefined;
}

function rollupSlo(members: ServiceNodeData[]): {
  sloStatus?: ServiceNodeData['sloStatus'];
  sloCount?: number;
} {
  // Per-service sloCount is the count in that service's worst status only
  // (see getWorstSloStatus). Sum counts for the rolled-up worst status, not
  // every member — otherwise healthy/degrading counts inflate a violated badge.
  const statuses = new Set<ServiceNodeData['sloStatus']>();
  for (const member of members) {
    if (member.sloStatus !== undefined) {
      statuses.add(member.sloStatus);
    }
  }

  const sloStatus = pickWorstSloStatus(statuses);
  if (sloStatus === undefined) {
    return {};
  }

  let sloCount = 0;
  let sawSloCount = false;
  for (const member of members) {
    if (member.sloStatus !== sloStatus || member.sloCount === undefined) {
      continue;
    }
    sawSloCount = true;
    sloCount += member.sloCount;
  }

  return {
    sloStatus,
    ...(sawSloCount ? { sloCount } : {}),
  };
}

function pickWorstSloStatus(
  statuses: Set<ServiceNodeData['sloStatus']>
): ServiceNodeData['sloStatus'] | undefined {
  for (const priority of SLO_STATUS_PRIORITY) {
    if (statuses.has(priority)) {
      return priority;
    }
  }
  if (statuses.has('noSLOs')) {
    return 'noSLOs';
  }
  return undefined;
}

function highestAnomaly(members: ServiceNodeData[]): ServiceNodeData['serviceAnomalyStats'] {
  let worst: ServiceNodeData['serviceAnomalyStats'];

  for (const member of members) {
    const candidate = member.serviceAnomalyStats;
    const score = candidate?.anomalyScore;
    if (score === undefined) {
      continue;
    }
    // Same “keep highest score” check as service-map anomaly fetch / agent builder
    if (worst?.anomalyScore === undefined || score > worst.anomalyScore) {
      worst = candidate;
    }
  }

  return worst;
}

function markEdgeBidirectional(existing: ServiceMapEdge, from?: ServiceMapEdge): ServiceMapEdge {
  const stroke = existing.style?.stroke ?? DEFAULT_EDGE_STYLE.stroke;
  return {
    ...existing,
    markerStart: existing.markerStart ?? from?.markerStart ?? createEdgeMarker(stroke),
    data: { ...existing.data, isBidirectional: true },
  };
}

/** One member pair. A queue, or an "N resources" node, is not a row. */
function toGroupConnection(
  source: string,
  target: string,
  direction: ServiceMapEdgeDirection & Pick<ServiceMapEdgeData, 'isGrouped' | 'groupedConnections'>
): ServiceGroupConnection | undefined {
  if (
    isMessagingExitSpan(direction.sourceData) ||
    (direction.isGrouped && !direction.groupedConnections?.length)
  ) {
    return undefined;
  }

  return {
    source,
    target,
    sourceLabel: direction.sourceLabel ?? source,
    targetLabel: direction.targetLabel ?? target,
    ...(direction.sourceData ? { sourceData: direction.sourceData } : {}),
    ...(direction.targetData ? { targetData: direction.targetData } : {}),
    ...(direction.resources ? { resources: direction.resources } : {}),
    ...(direction.isGrouped ? { isGrouped: true } : {}),
    ...(direction.groupedConnections?.length
      ? { groupedConnections: direction.groupedConnections }
      : {}),
  };
}

function appendConnection(
  list: ServiceGroupConnection[] | undefined,
  connection: ServiceGroupConnection | undefined
): ServiceGroupConnection[] | undefined {
  if (
    !connection ||
    list?.some((item) => item.source === connection.source && item.target === connection.target)
  ) {
    return list;
  }
  return [...(list ?? []), connection];
}

/** Group-name titles. `addGroupConnections` rebuilds `reverse` with these names. */
function withGroupLabels(
  edge: ServiceMapEdge,
  labels: ReadonlyMap<string, string>
): ServiceMapEdge {
  const { reverse: _reverse, ...rest } = edge.data ?? { isBidirectional: false };
  return {
    ...edge,
    data: {
      ...rest,
      sourceLabel: labels.get(edge.source) ?? edge.source,
      targetLabel: labels.get(edge.target) ?? edge.target,
    },
  };
}

/** Adds this member's pairs to the edge `markEdgeBidirectional` already merged. */
function addGroupConnections(
  stored: ServiceMapEdge,
  member: ServiceMapEdge,
  sameDirection: boolean,
  labels: ReadonlyMap<string, string>
): ServiceMapEdge {
  const data: ServiceMapEdgeData = { ...(stored.data ?? { isBidirectional: false }) };
  const memberData = member.data ?? { isBidirectional: false };
  const drawn = toGroupConnection(member.source, member.target, {
    ...memberData,
    sourceLabel: memberData.sourceLabel ?? labels.get(member.source),
    targetLabel: memberData.targetLabel ?? labels.get(member.target),
  });
  const reverse = memberData.reverse;
  const reverseSource = reverse?.sourceData?.id ?? reverse?.sourceLabel;
  const reverseTarget = reverse?.targetData?.id ?? reverse?.targetLabel;
  const opposite =
    reverse && reverseSource && reverseTarget
      ? toGroupConnection(reverseSource, reverseTarget, reverse)
      : undefined;
  const forwardList = appendConnection(
    data.serviceGroupConnections,
    sameDirection ? drawn : opposite
  );
  const backward = sameDirection ? opposite : drawn;
  const needsReverse = Boolean(
    data.isBidirectional || data.reverse || backward || memberData.isBidirectional
  );
  const reverseBase = data.reverse ?? {
    sourceLabel: data.targetLabel ?? stored.target,
    targetLabel: data.sourceLabel ?? stored.source,
  };
  const reverseList = appendConnection(reverseBase.serviceGroupConnections, backward);

  return {
    ...stored,
    data: {
      ...data,
      ...(forwardList ? { serviceGroupConnections: forwardList } : {}),
      ...(needsReverse
        ? {
            isBidirectional: true,
            reverse: {
              ...reverseBase,
              ...(reverseList ? { serviceGroupConnections: reverseList } : {}),
            },
          }
        : {}),
    },
  };
}

function rewriteEdges(
  edges: ServiceMapEdge[],
  remapEndpoint: (id: string) => string,
  collapsedServiceIds: Set<string>,
  openGroupIdByMemberId: ReadonlyMap<string, string>,
  labelById: ReadonlyMap<string, string>,
  closedGroupIds: ReadonlySet<string>
): ServiceMapEdge[] {
  const merged = new Map<string, ServiceMapEdge>();

  for (const edge of edges) {
    const source = remapEndpoint(edge.source);
    const target = remapEndpoint(edge.target);

    // Intra-group link (e.g. frontend→cart inside shop) — drop
    if (source === target) {
      continue;
    }

    // Safety net: after remap, endpoints should be group ids or untouched nodes.
    // Skip anything that still points at a collapsed service (bad/partial mapping).
    if (collapsedServiceIds.has(source) || collapsedServiceIds.has(target)) {
      continue;
    }

    const id = getEdgeId(source, target);
    const reverseId = getEdgeId(target, source);
    const existing = merged.get(id);
    const reversed = merged.get(reverseId);
    const touchesClosedGroup = closedGroupIds.has(source) || closedGroupIds.has(target);
    const remember = (stored: ServiceMapEdge, sameDirection: boolean) =>
      touchesClosedGroup ? addGroupConnections(stored, edge, sameDirection, labelById) : stored;

    if (existing) {
      // Same direction after remap (checkout→postgres + cart→postgres → shop→postgres).
      // Keep bidirectional markers if any member edge had them.
      const stored =
        edge.data?.isBidirectional && !existing.data?.isBidirectional
          ? markEdgeBidirectional(existing, edge)
          : existing;
      merged.set(id, remember(stored, true));
      continue;
    }

    if (reversed) {
      // Opposite direction after remap (checkout→billing + ledger→cart → shop↔finance).
      // Keep the first orientation; mark it bidirectional like markBidirectionalConnections.
      const stored = !reversed.data?.isBidirectional
        ? markEdgeBidirectional(reversed, edge)
        : reversed;
      merged.set(reverseId, remember(stored, false));
      continue;
    }

    const sourceGroupId = openGroupIdByMemberId.get(source);
    const isIntraGroup =
      sourceGroupId !== undefined && sourceGroupId === openGroupIdByMemberId.get(target);
    // Open-group calls between members are flagged in place.
    const stored: ServiceMapEdge = {
      ...edge,
      id,
      source,
      target,
      style: edge.style ?? DEFAULT_EDGE_STYLE,
      markerEnd: edge.markerEnd ?? createEdgeMarker(DEFAULT_EDGE_STYLE.stroke),
      ...(isIntraGroup
        ? {
            data: {
              ...edge.data,
              isBidirectional: edge.data?.isBidirectional ?? false,
              isIntraGroup,
            },
          }
        : {}),
    };
    merged.set(
      id,
      touchesClosedGroup
        ? addGroupConnections(withGroupLabels(stored, labelById), edge, true, labelById)
        : stored
    );
  }

  return [...merged.values()];
}
