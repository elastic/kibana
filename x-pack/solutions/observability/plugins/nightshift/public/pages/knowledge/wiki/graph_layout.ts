/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  KNOWLEDGE_CLUSTER,
  UNOWNED_CLUSTER,
  type KnowledgeGraph,
  type KnowledgeNode,
} from './knowledge_graph';

export interface NodePosition {
  x: number;
  y: number;
  r: number;
}

export interface ClusterPosition {
  id: string;
  x: number;
  y: number;
  r: number;
}

export interface GraphLayout {
  positions: Map<string, NodePosition>;
  clusters: ClusterPosition[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
// Every node carries its type icon, so the nodes are big enough (about 24px across at zoom 1) and
// spaced to leave room for them.
const MEMBER_SPACING = 28;
const CLUSTER_GAP = 48;

/**
 * The size of a node: a team grows with how much it holds, a service with how many investigations
 * concern it; everything else is the same size.
 */
export const nodeRadius = (node: KnowledgeNode, memberCount: number): number => {
  if (node.kind === 'team') {
    return Math.min(34, 15 + Math.sqrt(memberCount) * 1.8);
  }
  if (node.kind === 'service') {
    return 11 + Math.min(6, Math.sqrt(node.investigations) * 1.5);
  }
  return 11;
};

/** How the map groups its clusters: the cluster of each node, and the node that is a cluster's hub. */
export interface ClusterGrouping {
  /** Node id to the id of its cluster; a node with none sits in `fallback`. */
  assign: Map<string, string>;
  /** Cluster id to the node that sits at its centre (a team's own node, for example). */
  hubs?: Map<string, string>;
  /** The cluster for entries with no value; placed last. */
  fallback: string;
}

/**
 * Each team is a hub with its services spread around it on a sunflower spiral, and the clusters are
 * packed outward from the centre, biggest first. Deterministic, so the map does not jump between
 * renders, and fast enough for thousands of nodes.
 */
export const layoutKnowledgeGraph = (
  graph: KnowledgeGraph,
  grouping?: ClusterGrouping,
  /** Keeps a round hole of this radius free at the origin (the entry in the relationships view). */
  reserve = 0
): GraphLayout => {
  const members = new Map<string, KnowledgeNode[]>();
  for (const node of graph.nodes) {
    const clusterId = grouping ? (grouping.assign.get(node.id) ?? grouping.fallback) : node.cluster;
    const list = members.get(clusterId) ?? [];
    list.push(node);
    members.set(clusterId, list);
  }

  const positions = new Map<string, NodePosition>();
  const local: Array<{ id: string; r: number; nodes: Array<[string, NodePosition]> }> = [];

  for (const [clusterId, nodes] of members) {
    const hubId = grouping ? grouping.hubs?.get(clusterId) : clusterId;
    const hub = hubId === undefined ? undefined : nodes.find((node) => node.id === hubId);
    const rest = nodes
      .filter((node) => node !== hub)
      // Busy and certain nodes sit nearest the hub.
      .sort(
        (a, b) =>
          b.investigations - a.investigations ||
          Number(b.certainty === 'confirmed') - Number(a.certainty === 'confirmed') ||
          a.label.localeCompare(b.label)
      );
    const placed: Array<[string, NodePosition]> = [];
    const hubR = hub ? nodeRadius(hub, rest.length) : 0;
    if (hub) {
      placed.push([hub.id, { x: 0, y: 0, r: hubR }]);
    }
    let extent = hubR;
    rest.forEach((node, index) => {
      const r = nodeRadius(node, 0);
      const distance = (hub ? hubR + 10 : 0) + MEMBER_SPACING * Math.sqrt(index + 0.5);
      const angle = index * GOLDEN_ANGLE;
      placed.push([node.id, { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, r }]);
      extent = Math.max(extent, distance + r);
    });
    local.push({ id: clusterId, r: extent + 14, nodes: placed });
  }

  // Teams first, then the loose clusters, each biggest first.
  const order = (id: string) =>
    grouping
      ? Number(id === grouping.fallback)
      : id === UNOWNED_CLUSTER
        ? 1
        : id === KNOWLEDGE_CLUSTER
          ? 2
          : 0;
  local.sort((a, b) => order(a.id) - order(b.id) || b.r - a.r || a.id.localeCompare(b.id));

  const clusters: ClusterPosition[] = [];
  // The reserved hole takes part in the packing but is not a cluster of the layout.
  const blockers: ClusterPosition[] = reserve > 0 ? [{ id: '', x: 0, y: 0, r: reserve }] : [];
  for (const cluster of local) {
    let x = 0;
    let y = 0;
    if (clusters.length + blockers.length > 0) {
      // Walk a spiral out from the centre and take the first spot that clears every cluster.
      for (let step = 0; step < 20000; step++) {
        const angle = step * 0.35;
        const distance = 4 * step;
        const cx = Math.cos(angle) * distance;
        const cy = Math.sin(angle) * distance * 0.8;
        const clear = [...blockers, ...clusters].every(
          (other) => Math.hypot(other.x - cx, other.y - cy) >= other.r + cluster.r + CLUSTER_GAP
        );
        if (clear) {
          x = cx;
          y = cy;
          break;
        }
      }
    }
    clusters.push({ id: cluster.id, x, y, r: cluster.r });
    for (const [id, position] of cluster.nodes) {
      positions.set(id, { x: position.x + x, y: position.y + y, r: position.r });
    }
  }

  const bounds = clusters.reduce(
    (acc, cluster) => ({
      minX: Math.min(acc.minX, cluster.x - cluster.r),
      minY: Math.min(acc.minY, cluster.y - cluster.r),
      maxX: Math.max(acc.maxX, cluster.x + cluster.r),
      maxY: Math.max(acc.maxY, cluster.y + cluster.r),
    }),
    { minX: -100, minY: -100, maxX: 100, maxY: 100 }
  );

  return { positions, clusters, bounds };
};

/** Arc length per node on a ring, so icons sit side by side without overlapping. */
const RING_SPACING = 34;
const RING_GAP = 110;
const FIRST_RING = 130;
const LABEL_OFFSET = 46;
/** Free space between the entry in the middle and the groups packed around it. */
const CENTER_CLEARANCE = 36;

/**
 * The relationships view. With a Group by: the clustered layout of the normal map, restricted to
 * the related entries, with the entry in the middle. Without one (or when the entry is missing):
 * the entry in the middle, what it relates to on a ring around it, and at
 * level two the next ring out. Each ring is ordered by group (the map's Group by), so a group sits
 * together, and each group gets a label outside the rings (a cluster with no radius, so only its
 * label is drawn). Compact, so it fits the map at a zoom where the icons can be read.
 */
export const layoutAround = (
  graph: KnowledgeGraph,
  centerId: string,
  levels: Map<string, number>,
  grouping?: {
    assign: Map<string, string>;
    order: string[];
    fallback: string;
    hubs?: Map<string, string>;
  }
): GraphLayout => {
  const center0 = graph.byId.get(centerId);
  if (grouping && center0) {
    // Clustered like the normal map, by the active Group by: the entry sits in the middle with a
    // free zone around it, and the related entries are packed into their groups around that.
    const centerR = nodeRadius(center0, 0);
    const rest = { ...graph, nodes: graph.nodes.filter((node) => node.id !== centerId) };
    const packed = layoutKnowledgeGraph(
      rest,
      { assign: grouping.assign, hubs: grouping.hubs, fallback: grouping.fallback },
      centerR + CENTER_CLEARANCE
    );
    const positions = new Map(packed.positions);
    positions.set(centerId, { x: 0, y: 0, r: centerR });
    const reach = centerR + CENTER_CLEARANCE;
    return {
      positions,
      clusters: packed.clusters,
      bounds: {
        minX: Math.min(packed.bounds.minX, -reach),
        minY: Math.min(packed.bounds.minY, -reach),
        maxX: Math.max(packed.bounds.maxX, reach),
        maxY: Math.max(packed.bounds.maxY, reach),
      },
    };
  }
  const positions = new Map<string, NodePosition>();
  const groupOf = (id: string) => (grouping ? (grouping.assign.get(id) ?? grouping.fallback) : '');
  const rank = (id: string) => {
    const index = grouping ? grouping.order.indexOf(groupOf(id)) : 0;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  const center = graph.byId.get(centerId);
  if (center) {
    positions.set(centerId, { x: 0, y: 0, r: nodeRadius(center, 0) });
  }
  const anchors = new Map<string, { sumX: number; sumY: number; count: number }>();
  let outer = 0;
  let inner = FIRST_RING;
  for (const ring of [1, 2]) {
    const members = graph.nodes
      .filter((node) => node.id !== centerId && (levels.get(node.id) ?? 1) === ring)
      .sort((a, b) => rank(a.id) - rank(b.id) || a.label.localeCompare(b.label));
    if (members.length === 0) {
      continue;
    }
    const radius = Math.max(inner, (members.length * RING_SPACING) / (2 * Math.PI));
    members.forEach((node, index) => {
      // Start at the top and go round clockwise.
      const angle = -Math.PI / 2 + (index / members.length) * 2 * Math.PI;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      positions.set(node.id, { x, y, r: Math.min(nodeRadius(node, 0), 16) });
      const anchor = anchors.get(groupOf(node.id)) ?? { sumX: 0, sumY: 0, count: 0 };
      anchors.set(groupOf(node.id), {
        sumX: anchor.sumX + Math.cos(angle),
        sumY: anchor.sumY + Math.sin(angle),
        count: anchor.count + 1,
      });
    });
    outer = radius;
    inner = radius + RING_GAP;
  }
  const labelRadius = outer + LABEL_OFFSET;
  const clusters: ClusterPosition[] = grouping
    ? [...anchors].map(([id, { sumX, sumY, count }]) => {
        const length = Math.hypot(sumX, sumY) || 1;
        // A group spread round the whole ring has no direction; put its label at the top.
        const [dx, dy] = length / count < 0.2 ? [0, -1] : [sumX / length, sumY / length];
        return { id, x: dx * labelRadius, y: dy * labelRadius, r: 0 };
      })
    : [];
  const extent = Math.max(labelRadius + 40, 160);
  return {
    positions,
    clusters,
    bounds: { minX: -extent, minY: -extent, maxX: extent, maxY: extent },
  };
};
