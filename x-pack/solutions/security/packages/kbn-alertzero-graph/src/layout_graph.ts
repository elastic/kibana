/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { graphlib, layout } from '@dagrejs/dagre';
import { GRID_SIZE, NODE_SEPARATION, RANK_SEPARATION } from './constants';
import type { CanvasDirection, CanvasEdge, CanvasNode, CanvasNodeSize } from './types';

export interface LayoutGraphOptions<T extends Record<string, unknown>> {
  /** Size reserved for each node; dagre spaces nodes using it. */
  getNodeSize: (node: CanvasNode<T>) => CanvasNodeSize;
  direction?: CanvasDirection;
  /** Space between ranks (the columns of an `LR` layout, the rows of a `TB` one). */
  rankSeparation?: number;
}

interface DagrePositionedNode {
  x: number;
  y: number;
  width: number;
  height: number;
}

const snapped = (value: number): number => Math.round(value / GRID_SIZE) * GRID_SIZE;

/**
 * Lays the graph out with dagre and returns every input node with a top-left `position`
 * (the anchor React Flow uses). The node CENTER is snapped to the grid and the top-left derived from
 * it, so nodes of one rank share a center x and nodes of a straight chain share one center y however
 * different their sizes are (the edges between them stay horizontal). A node with an odd size thus
 * has a half-pixel top-left, which keeps its center on the line.
 */
export const layoutGraph = <T extends Record<string, unknown>>(
  nodes: Array<CanvasNode<T>>,
  edges: CanvasEdge[],
  { getNodeSize, direction = 'LR', rankSeparation = RANK_SEPARATION }: LayoutGraphOptions<T>
): Array<CanvasNode<T> & { position: { x: number; y: number } }> => {
  const graph = new graphlib.Graph({ directed: true })
    .setGraph({
      rankdir: direction,
      ranksep: rankSeparation,
      nodesep: NODE_SEPARATION,
    })
    .setDefaultEdgeLabel(() => ({}));

  const nodeIds = new Set(nodes.map(({ id }) => id));

  nodes.forEach((node) => {
    const { width, height } = getNodeSize(node);
    graph.setNode(node.id, { width, height });
  });

  edges
    .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
    .forEach(({ source, target }) => graph.setEdge(source, target));

  layout(graph);

  return nodes.map((node) => {
    const { x, y, width, height } = graph.node(node.id) as DagrePositionedNode;

    // dagre anchors nodes at their center, React Flow at their top-left corner.
    return {
      ...node,
      position: { x: snapped(x) - width / 2, y: snapped(y) - height / 2 },
    };
  });
};
