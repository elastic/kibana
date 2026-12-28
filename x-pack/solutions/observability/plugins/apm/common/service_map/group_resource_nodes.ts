/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Groups nodes for the service map.
 * This is a native implementation of resource node grouping.
 */

import { i18n } from '@kbn/i18n';
import type {
  ServiceMapNode,
  ServiceMapEdge,
  GroupedNodeData,
  GroupInfo,
  GroupResourceNodesResult,
} from './types';
import { isDependencyNodeData } from './types';
import { isSpanGroupingSupported, getEdgeId, createEdgeMarker } from './utils';
import { MINIMUM_GROUP_SIZE, DEFAULT_EDGE_STYLE } from './constants';

/**
 * Check if a node is eligible for grouping (external dependency with supported span type).
 */
function isGroupableNode(node: ServiceMapNode): boolean {
  if (!isDependencyNodeData(node.data)) return false;

  return isSpanGroupingSupported(node.data.spanType, node.data.spanSubtype);
}

/** A resource group whose members share sources and the same direction on each source. */
interface ResourceGroup extends GroupInfo {
  /** Sources for which every member of the group also flows back. */
  bidirectionalSources: ReadonlySet<string>;
}

/**
 * Group id. Each source is encoded, so a service named `orders|1` does not share the
 * bidirectional id of `orders`, and a `;` inside a name does not look like two sources.
 * A one-way group of plain names keeps the id it had before direction was part of the key.
 */
function resourceGroupId(
  sources: readonly string[],
  bidirectionalSources: ReadonlySet<string>
): string {
  const sourceKey = sources.map((source) => encodeURIComponent(source)).join(';');
  if (bidirectionalSources.size === 0) {
    return `resourceGroup{${sourceKey}}`;
  }
  const directionKey = sources
    .map((source) => (bidirectionalSources.has(source) ? '1' : '0'))
    .join('');
  return `resourceGroup{${sourceKey}|${directionKey}}`;
}

/**
 * Find groups of nodes that share the same sources and have ≥ `MINIMUM_GROUP_SIZE` targets.
 * Members must also share each source's direction: a topic that flows back is not grouped
 * with topics that do not, so one reverse topic cannot mark the whole group bidirectional.
 */
function findGroups(nodes: ServiceMapNode[], edges: ServiceMapEdge[]): ResourceGroup[] {
  const groupableNodeIds = new Set(nodes.filter(isGroupableNode).map((n) => n.id));

  // target -> source -> bidirectional. A repeated source stays bidirectional if either edge is.
  const linksByTarget = new Map<string, Map<string, boolean>>();
  for (const edge of edges) {
    // The map keeps queue → service for a queue a service both publishes to and consumes:
    // group it like service → queue.
    const isReversed =
      edge.data?.isBidirectional &&
      groupableNodeIds.has(edge.source) &&
      !groupableNodeIds.has(edge.target);
    const [source, target] = isReversed ? [edge.target, edge.source] : [edge.source, edge.target];
    if (groupableNodeIds.has(target)) {
      const links = linksByTarget.get(target) ?? new Map<string, boolean>();
      links.set(source, (links.get(source) ?? false) || !!edge.data?.isBidirectional);
      linksByTarget.set(target, links);
    }
  }

  // Group by the same sources and the same direction on each of them.
  const groups = new Map<string, ResourceGroup>();
  for (const [target, links] of linksByTarget) {
    const sources = [...links.keys()].sort();
    const bidirectionalSources = new Set(sources.filter((source) => links.get(source)));
    const groupId = resourceGroupId(sources, bidirectionalSources);
    const group = groups.get(groupId) ?? {
      id: groupId,
      sources,
      targets: [],
      bidirectionalSources,
    };
    group.targets.push(target);
    groups.set(groupId, group);
  }

  // Only keep groups with ≥ `MINIMUM_GROUP_SIZE` targets
  return [...groups.values()].filter((g) => g.targets.length >= MINIMUM_GROUP_SIZE);
}

function getGroupedConnections(
  group: GroupInfo,
  nodesById: Map<string, ServiceMapNode>
): GroupedNodeData['groupedConnections'] {
  const groupedConnections: GroupedNodeData['groupedConnections'] = [];
  for (const targetId of group.targets) {
    const node = nodesById.get(targetId);
    if (node && isDependencyNodeData(node.data)) {
      groupedConnections.push({
        id: node.data.id,
        label: node.data.label,
        spanType: node.data.spanType,
        spanSubtype: node.data.spanSubtype,
      });
    }
  }
  return groupedConnections;
}

/**
 * Create a grouped node from a group of nodes.
 */
function createGroupedNode(
  group: GroupInfo,
  nodesById: Map<string, ServiceMapNode>,
  groupedConnections: GroupedNodeData['groupedConnections']
): ServiceMapNode {
  const firstTarget = nodesById.get(group.targets[0]);
  const firstData =
    firstTarget && isDependencyNodeData(firstTarget.data) ? firstTarget.data : undefined;

  const groupedData: GroupedNodeData = {
    id: group.id,
    label: i18n.translate('xpack.apm.serviceMap.resourceCountLabel', {
      defaultMessage: '{count} resources',
      values: { count: group.targets.length },
    }),
    isService: false,
    isGrouped: true,
    spanType: firstData?.spanType,
    spanSubtype: firstData?.spanSubtype,
    groupedConnections,
    count: group.targets.length,
  };

  return {
    id: group.id,
    type: 'groupedResources',
    position: { x: 0, y: 0 },
    data: groupedData,
  };
}

/**
 * Create edges from sources to a grouped node
 */
function createIncomingGroupedEdges(
  group: ResourceGroup,
  groupedConnections: GroupedNodeData['groupedConnections']
): ServiceMapEdge[] {
  // The request flyout lists the grouped resources of the edge. Direction is uniform
  // across the group, so the reverse label counts only resources that flow back.
  return group.sources.map((source) => {
    const isBidirectional = group.bidirectionalSources.has(source);
    return {
      id: `${source}~>${group.id}`,
      source,
      target: group.id,
      type: 'default' as const,
      style: DEFAULT_EDGE_STYLE,
      markerEnd: createEdgeMarker(),
      ...(isBidirectional && { markerStart: createEdgeMarker() }),
      data: { isBidirectional, isGrouped: true, groupedConnections },
    };
  });
}

function createOutgoingGroupedEdges(
  groups: GroupInfo[],
  edges: ServiceMapEdge[],
  groupedNodeIds: Set<string>
): ServiceMapEdge[] {
  const nodeToGroup = new Map<string, string>();
  const outgoingEdgeKeys = new Set<string>();
  const outgoingEdges: ServiceMapEdge[] = [];

  for (const group of groups) {
    for (const target of group.targets) {
      nodeToGroup.set(target, group.id);
    }
  }

  for (const edge of edges) {
    const groupId = nodeToGroup.get(edge.source);
    // A bidirectional edge back to a source is drawn by the incoming edge of the group.
    if (groupId && !groupedNodeIds.has(edge.target) && !edge.data?.isBidirectional) {
      const edgeKey = `${groupId}~>${edge.target}`;
      if (!outgoingEdgeKeys.has(edgeKey)) {
        outgoingEdgeKeys.add(edgeKey);
        outgoingEdges.push({
          id: edgeKey,
          source: groupId,
          target: edge.target,
          type: 'default' as const,
          style: DEFAULT_EDGE_STYLE,
          markerEnd: createEdgeMarker(),
          data: { isBidirectional: false, isGrouped: true },
        });
      }
    }
  }

  return outgoingEdges;
}

/**
 * Groups nodes that share the same sources.
 * Nodes with 4+ targets from the same source(s) are grouped into a single node.
 *
 * This is a native ReactFlow implementation that doesn't require
 * grouping.
 */
export function groupResourceNodes(
  nodes: ServiceMapNode[],
  edges: ServiceMapEdge[]
): GroupResourceNodesResult {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));

  const groups = findGroups(nodes, edges);

  // Collect IDs of nodes/edges that will be grouped
  const groupedNodeIds = new Set<string>();
  const groupedEdgeIds = new Set<string>();

  for (const group of groups) {
    for (const target of group.targets) {
      groupedNodeIds.add(target);
      for (const source of group.sources) {
        groupedEdgeIds.add(getEdgeId(source, target));
      }
    }
  }

  const ungroupedNodes = nodes.filter((n) => !groupedNodeIds.has(n.id));
  const ungroupedEdges = edges.filter(
    (e) => !groupedEdgeIds.has(getEdgeId(e.source, e.target)) && !groupedNodeIds.has(e.source)
  );

  // Create grouped nodes and edges; the node and its incoming edges share one connections array
  const connectionsByGroup = new Map(
    groups.map((g) => [g.id, getGroupedConnections(g, nodesById)])
  );
  const groupedNodes = groups.map((g) =>
    createGroupedNode(g, nodesById, connectionsByGroup.get(g.id)!)
  );
  const incomingGroupedEdges = groups.flatMap((g) =>
    createIncomingGroupedEdges(g, connectionsByGroup.get(g.id)!)
  );
  const outgoingGroupedEdges = createOutgoingGroupedEdges(groups, edges, groupedNodeIds);

  return {
    nodes: [...ungroupedNodes, ...groupedNodes],
    edges: [...ungroupedEdges, ...incomingGroupedEdges, ...outgoingGroupedEdges],
    nodesCount: ungroupedNodes.length,
  };
}
