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
const MEMBER_SPACING = 13;
const CLUSTER_GAP = 36;

export const nodeRadius = (node: KnowledgeNode, memberCount: number): number => {
  if (node.kind === 'team') {
    return Math.min(28, 11 + Math.sqrt(memberCount) * 1.6);
  }
  if (node.kind === 'service') {
    return 4 + Math.min(7, Math.sqrt(node.investigations) * 2);
  }
  return 6;
};

/**
 * Each team is a hub with its services spread around it on a sunflower spiral, and the clusters are
 * packed outward from the centre, biggest first. Deterministic, so the map does not jump between
 * renders, and fast enough for thousands of nodes.
 */
export const layoutKnowledgeGraph = (graph: KnowledgeGraph): GraphLayout => {
  const members = new Map<string, KnowledgeNode[]>();
  for (const node of graph.nodes) {
    const list = members.get(node.cluster) ?? [];
    list.push(node);
    members.set(node.cluster, list);
  }

  const positions = new Map<string, NodePosition>();
  const local: Array<{ id: string; r: number; nodes: Array<[string, NodePosition]> }> = [];

  for (const [clusterId, nodes] of members) {
    const hub = nodes.find((node) => node.id === clusterId);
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
  const order = (id: string) => (id === UNOWNED_CLUSTER ? 1 : id === KNOWLEDGE_CLUSTER ? 2 : 0);
  local.sort((a, b) => order(a.id) - order(b.id) || b.r - a.r || a.id.localeCompare(b.id));

  const clusters: ClusterPosition[] = [];
  for (const cluster of local) {
    let x = 0;
    let y = 0;
    if (clusters.length > 0) {
      // Walk a spiral out from the centre and take the first spot that clears every cluster.
      for (let step = 0; step < 20000; step++) {
        const angle = step * 0.35;
        const distance = 4 * step;
        const cx = Math.cos(angle) * distance;
        const cy = Math.sin(angle) * distance * 0.8;
        const clear = clusters.every(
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
