/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Dagre from '@dagrejs/dagre';
import type { XYPosition } from '@xyflow/react';
import {
  COLUMN_GAP,
  NODE_HEIGHT_BY_TYPE,
  NODE_HEIGHT_ESTIMATE,
  NODE_WIDTH_ESTIMATE,
  ROUTING_RULE_ROW_HEIGHT,
  ROW_GAP,
} from './canvas_constants';
import { DESTINATION_NODE_TYPE, ROUTING_NODE_TYPE } from './types';

interface LayoutNode {
  id: string;
  type?: string;
  /** React Flow's measured DOM size, present once the node has been rendered. */
  measured?: { height?: number };
  /** A routing node lists its rules in `rules`, one row each. */
  data?: Record<string, unknown>;
}

interface LayoutEdge {
  source: string;
  target: string;
  /** Which of the source's handles the edge leaves from, such as a routing rule. */
  sourceHandle?: string | null;
}

// Dagre spaces nodes edge-to-edge, so translate the design's center-to-center
// column/row gaps into the separation dagre expects. A uniform node footprint
// keeps the flow on the same tidy grid regardless of each card's real width.
const RANK_SEPARATION = Math.max(COLUMN_GAP - NODE_WIDTH_ESTIMATE, 0);
const NODE_SEPARATION = Math.max(ROW_GAP - NODE_HEIGHT_ESTIMATE, 0);

const getNodeHeight = ({ type, measured, data }: LayoutNode): number => {
  if (measured?.height !== undefined) {
    return measured.height;
  }
  const height = (type ? NODE_HEIGHT_BY_TYPE[type] : undefined) ?? NODE_HEIGHT_ESTIMATE;
  const rules = type === ROUTING_NODE_TYPE ? data?.rules : undefined;
  const ruleCount = Array.isArray(rules) ? rules.length : 0;
  return height + Math.max(ruleCount - 1, 0) * ROUTING_RULE_ROW_HEIGHT;
};

// Dagre keeps the uniform grid for every card, and only reserves more room for a
// card taller than that, such as a routing node with several rules.
const getLayoutHeight = (node: LayoutNode): number =>
  Math.max(getNodeHeight(node), NODE_HEIGHT_ESTIMATE);

const getHandleIndex = (handle: string | null | undefined): number => {
  const index = /\d+$/.exec(handle ?? '')?.[0];
  return index === undefined ? 0 : Number(index);
};

/**
 * Dagre knows nothing about handles, and it stacks the targets of a node in the
 * reverse of the order it sees the edges in. Handing it each source's edges last
 * rule first puts the first rule's target on top, in the same order as the rules,
 * so the lines out of a routing node do not cross. Sources keep the order they
 * first appear in.
 */
const orderEdgesForLayout = (edges: LayoutEdge[]): LayoutEdge[] => {
  const bySource = new Map<string, LayoutEdge[]>();
  edges.forEach((edge) => {
    bySource.set(edge.source, [...(bySource.get(edge.source) ?? []), edge]);
  });
  return [...bySource.values()].flatMap((group) =>
    group.sort((a, b) => getHandleIndex(a.sourceHandle) - getHandleIndex(b.sourceHandle)).reverse()
  );
};

// Center-to-center distances between successive dagre ranks and rows.
const COLUMN_PITCH = NODE_WIDTH_ESTIMATE + RANK_SEPARATION;
const ROW_PITCH = NODE_HEIGHT_ESTIMATE + NODE_SEPARATION;

/**
 * Dagre assigns each node to a rank by its depth in the flow and minimizes edge
 * crossings within each rank, so richer topologies (pipelines, routing, fan-out)
 * lay out cleanly without any bespoke graph code here. Independent flows are
 * stacked vertically. Positions are normalized so the graph's top-left sits at
 * the origin, and returned as React Flow top-left coordinates.
 *
 * For the current unit topology (sources feeding destinations) this still yields
 * sources in column 0 and destinations in column 1.
 *
 * Dagre ranks any unconnected node in the first column, which is where sources
 * live. Destinations that nothing feeds yet are therefore kept out of dagre and
 * stacked in the destination column instead, so a new destination shows up on
 * the right, ready to be wired to a source on the left.
 */
export const layoutGraph = (nodes: LayoutNode[], edges: LayoutEdge[]): Map<string, XYPosition> => {
  const positions = new Map<string, XYPosition>();
  if (nodes.length === 0) {
    return positions;
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  const layoutEdges = edges.filter(
    ({ source, target }) => nodeIds.has(source) && nodeIds.has(target)
  );
  const connectedIds = new Set(layoutEdges.flatMap(({ source, target }) => [source, target]));
  const isUnconnectedDestination = (node: LayoutNode): boolean =>
    node.type === DESTINATION_NODE_TYPE && !connectedIds.has(node.id);
  const flowNodes = nodes.filter((node) => !isUnconnectedDestination(node));
  const unconnectedDestinations = nodes.filter(isUnconnectedDestination);

  const graph = new Dagre.graphlib.Graph({ directed: true, compound: false })
    .setGraph({
      rankdir: 'LR',
      ranksep: RANK_SEPARATION,
      nodesep: NODE_SEPARATION,
      marginx: 0,
      marginy: 0,
    })
    .setDefaultEdgeLabel(() => ({}));

  flowNodes.forEach((node) => {
    graph.setNode(node.id, { width: NODE_WIDTH_ESTIMATE, height: getLayoutHeight(node) });
  });
  orderEdgesForLayout(layoutEdges).forEach(({ source, target }) => {
    graph.setEdge(source, target);
  });

  Dagre.layout(graph);

  // Node centers, as dagre reports them.
  const centers = new Map<string, XYPosition>();
  flowNodes.forEach((node) => {
    const laidOut = graph.node(node.id);
    if (laidOut) {
      centers.set(node.id, { x: laidOut.x, y: laidOut.y });
    }
  });

  if (unconnectedDestinations.length > 0) {
    const flowCenters = [...centers.values()];
    const connectedDestinationCenters = flowNodes.flatMap((node) => {
      const center = centers.get(node.id);
      return node.type === DESTINATION_NODE_TYPE && center ? [center] : [];
    });
    // Join the column the connected destinations already occupy, or open a new
    // one to the right of the flow when there is none yet.
    let columnX = 0;
    if (connectedDestinationCenters.length > 0) {
      columnX = Math.max(...connectedDestinationCenters.map(({ x }) => x));
    } else if (flowCenters.length > 0) {
      columnX = Math.max(...flowCenters.map(({ x }) => x)) + COLUMN_PITCH;
    }
    const columnCenters = flowCenters.filter(({ x }) => x === columnX);
    const firstY =
      columnCenters.length > 0
        ? Math.max(...columnCenters.map(({ y }) => y)) + ROW_PITCH
        : Math.min(...flowCenters.map(({ y }) => y), NODE_HEIGHT_ESTIMATE / 2);
    unconnectedDestinations.forEach((node, index) => {
      centers.set(node.id, { x: columnX, y: firstY + index * ROW_PITCH });
    });
  }

  // Convert centers to top-left and normalize so the whole graph starts at the
  // origin (keeps callers and tests independent of dagre's internal offsets).
  let minX = Infinity;
  let minY = Infinity;
  nodes.forEach((node) => {
    const center = centers.get(node.id);
    if (!center) {
      return;
    }
    minX = Math.min(minX, center.x - NODE_WIDTH_ESTIMATE / 2);
    minY = Math.min(minY, center.y - getNodeHeight(node) / 2);
  });
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
  }

  nodes.forEach((node) => {
    const center = centers.get(node.id);
    if (!center) {
      positions.set(node.id, { x: 0, y: 0 });
      return;
    }
    positions.set(node.id, {
      x: Math.round(center.x - NODE_WIDTH_ESTIMATE / 2 - minX),
      y: Math.round(center.y - getNodeHeight(node) / 2 - minY),
    });
  });

  return positions;
};

interface PositionedNode extends LayoutNode {
  position: XYPosition;
}

interface ApplyLayoutOptions {
  /**
   * When provided, only these nodes are re-laid-out (a "Tidy up selection");
   * everything else keeps its current position and the tidied block is anchored
   * to the selection's current top-left so it arranges in place instead of
   * jumping to the origin.
   */
  onlyIds?: Set<string>;
  /**
   * The `onlyIds` nodes whose current positions anchor the tidied block. Leave
   * out nodes that have no meaningful position yet, such as one just added to
   * the flow. Defaults to every node in `onlyIds`.
   */
  anchorIds?: ReadonlySet<string>;
}

/**
 * Returns the ids of every node reachable from the given nodes, in either edge
 * direction: the whole flow those nodes belong to.
 */
export const getConnectedNodeIds = (
  seedIds: Iterable<string>,
  edges: LayoutEdge[]
): Set<string> => {
  const neighbors = new Map<string, string[]>();
  edges.forEach(({ source, target }) => {
    neighbors.set(source, [...(neighbors.get(source) ?? []), target]);
    neighbors.set(target, [...(neighbors.get(target) ?? []), source]);
  });

  const connected = new Set(seedIds);
  const pending = [...connected];
  while (pending.length > 0) {
    const id = pending.pop();
    (id === undefined ? [] : (neighbors.get(id) ?? [])).forEach((neighborId) => {
      if (!connected.has(neighborId)) {
        connected.add(neighborId);
        pending.push(neighborId);
      }
    });
  }
  return connected;
};

/**
 * Re-runs {@link layoutGraph} against live nodes and returns a new array with the
 * updated positions, preserving every other node property. This is the runtime
 * "Tidy up" action; the build-time graph builder keeps using `layoutGraph`
 * directly.
 */
export const applyLayout = <N extends PositionedNode>(
  nodes: N[],
  edges: LayoutEdge[],
  { onlyIds, anchorIds }: ApplyLayoutOptions = {}
): N[] => {
  const targetNodes = onlyIds ? nodes.filter((node) => onlyIds.has(node.id)) : nodes;
  if (targetNodes.length === 0) {
    return nodes;
  }

  const targetIds = new Set(targetNodes.map((node) => node.id));
  const targetEdges = edges.filter(
    (edge) => targetIds.has(edge.source) && targetIds.has(edge.target)
  );

  const positions = layoutGraph(targetNodes, targetEdges);

  // For a selection-only tidy, shift the laid-out block back onto the
  // selection's current top-left so it stays where the user is looking.
  let offsetX = 0;
  let offsetY = 0;
  if (onlyIds) {
    // Measure the same nodes before and after, so the anchors' top-left stays put.
    const requestedAnchors = anchorIds ? targetNodes.filter(({ id }) => anchorIds.has(id)) : [];
    const anchorNodes = requestedAnchors.length > 0 ? requestedAnchors : targetNodes;
    const laidPositions = anchorNodes.flatMap(({ id }) => {
      const position = positions.get(id);
      return position ? [position] : [];
    });
    const currentMinX = Math.min(...anchorNodes.map((node) => node.position.x));
    const currentMinY = Math.min(...anchorNodes.map((node) => node.position.y));
    const laidMinX = Math.min(...laidPositions.map((position) => position.x));
    const laidMinY = Math.min(...laidPositions.map((position) => position.y));
    offsetX = currentMinX - laidMinX;
    offsetY = currentMinY - laidMinY;
  }

  return nodes.map((node) => {
    const position = positions.get(node.id);
    if (!position) {
      return node;
    }
    return { ...node, position: { x: position.x + offsetX, y: position.y + offsetY } };
  });
};
