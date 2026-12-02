/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { graphlib, layout } from '@dagrejs/dagre';
import { getAsideAnchors } from './aside_nodes';
import { ASIDE_GAP, GRID_SIZE, NODE_SEPARATION, RANK_SEPARATION } from './constants';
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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Highest number of `ASIDE_GAP` steps a side note is moved up to clear other nodes. */
const MAX_ASIDE_PUSH_UP_STEPS = 100;

const overlaps = (first: Box, second: Box): boolean =>
  first.x < second.x + second.width &&
  second.x < first.x + first.width &&
  first.y < second.y + second.height &&
  second.y < first.y + first.height;

/** Rounds to a whole or a half pixel: the grid of side notes (their center is not snapped). */
const toHalfPixel = (value: number): number => Math.round(value * 2) / 2;

const snapped = (value: number): number => Math.round(value / GRID_SIZE) * GRID_SIZE;

/**
 * Lays the graph out with dagre and returns every input node with a top-left `position`
 * (the anchor React Flow uses). The node CENTER is snapped to the grid and the top-left derived from
 * it, so nodes of one rank share a center x and nodes of a straight chain share one center y however
 * different their sizes are (the edges between them stay horizontal). A node with an odd size thus
 * has a half-pixel top-left, which keeps its center on the line.
 *
 * Nodes with `asideOf` (side notes, see `CanvasNode`) take no part in the dagre layout, nor do the
 * edges touching them: every other node lands exactly where it would without them. Each side note is
 * then centered on its anchor with its bottom edge `ASIDE_GAP` above the anchor's top edge (several
 * notes of one anchor stand side by side, `NODE_SEPARATION` apart, centered as a group). While a
 * note's box overlaps the box of any other node or already placed note, ALL the notes of that anchor
 * move up together by `ASIDE_GAP` (at most 100 times), so notes of one anchor never overlap each
 * other. A note's center is not snapped to the grid: its top-left lands on a whole or a half pixel.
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

  const asideAnchors = getAsideAnchors(nodes);
  const isAside = ({ id }: CanvasNode): boolean => asideAnchors.has(id);
  const gridNodes = nodes.filter((node) => !isAside(node));
  const nodeIds = new Set(gridNodes.map(({ id }) => id));

  gridNodes.forEach((node) => {
    const { width, height } = getNodeSize(node);
    graph.setNode(node.id, { width, height });
  });

  edges
    .filter(({ source, target }) => nodeIds.has(source) && nodeIds.has(target))
    .forEach(({ source, target }) => graph.setEdge(source, target));

  layout(graph);

  const boxes = new Map<string, Box>(
    gridNodes.map(({ id }) => {
      const { x, y, width, height } = graph.node(id) as DagrePositionedNode;

      // dagre anchors nodes at their center, React Flow at their top-left corner.
      return [id, { x: snapped(x) - width / 2, y: snapped(y) - height / 2, width, height }];
    })
  );

  const notesByAnchor = new Map<string, CanvasNode<T>[]>();
  nodes.forEach((note) => {
    const anchorId = asideAnchors.get(note.id);
    if (anchorId !== undefined) {
      notesByAnchor.set(anchorId, [...(notesByAnchor.get(anchorId) ?? []), note]);
    }
  });

  notesByAnchor.forEach((notes, anchorId) => {
    const anchor = boxes.get(anchorId);
    if (!anchor) {
      return;
    }

    const sizes = notes.map((note) => getNodeSize(note));
    const groupWidth =
      sizes.reduce((total, { width }) => total + width, 0) + NODE_SEPARATION * (notes.length - 1);
    let left = anchor.x + anchor.width / 2 - groupWidth / 2;
    const placed = notes.map((note, index) => {
      const { width, height } = sizes[index];
      const box = {
        id: note.id,
        x: toHalfPixel(left),
        y: toHalfPixel(anchor.y - ASIDE_GAP - height),
        width,
        height,
      };
      left += width + NODE_SEPARATION;
      return box;
    });

    for (
      let step = 0;
      step < MAX_ASIDE_PUSH_UP_STEPS &&
      placed.some((box) => Array.from(boxes.values()).some((other) => overlaps(box, other)));
      step++
    ) {
      placed.forEach((box) => {
        box.y -= ASIDE_GAP;
      });
    }

    placed.forEach(({ id, ...box }) => boxes.set(id, box));
  });

  return nodes.map((node) => {
    const { x, y } = boxes.get(node.id) ?? { x: 0, y: 0 };

    return { ...node, position: { x, y } };
  });
};
