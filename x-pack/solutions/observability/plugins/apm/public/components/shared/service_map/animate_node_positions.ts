/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node, XYPosition } from '@xyflow/react';

/** Where a node slides from and to. */
export interface NodeMove {
  from: XYPosition;
  to: XYPosition;
}

/** The nodes of one frame, and where the animation put each node that it still moves. */
export interface NodeMovesFrame<T extends Node> {
  nodes: T[];
  positions: Map<string, XYPosition>;
}

/** Starts fast and slows down to a stop: `progress` from 0 to 1, clamped. */
export const easeOutCubic = (progress: number): number => {
  const clamped = Math.min(Math.max(progress, 0), 1);
  return 1 - (1 - clamped) ** 3;
};

const isSamePosition = (first: XYPosition, second: XYPosition): boolean =>
  first.x === second.x && first.y === second.y;

/** The moves that take the nodes to where they are in `targetNodes`, for the nodes that move. */
export function getNodeMoves<T extends Node>(
  currentNodes: readonly T[],
  targetNodes: readonly T[]
): Map<string, NodeMove> {
  const currentPositions = new Map(currentNodes.map(({ id, position }) => [id, position] as const));
  const moves = new Map<string, NodeMove>();
  for (const { id, position: to } of targetNodes) {
    const from = currentPositions.get(id);
    if (from && !isSamePosition(from, to)) {
      moves.set(id, { from, to });
    }
  }
  return moves;
}

/** Where the node is at `progress` of its move, eased. It is exactly at `to` at the end. */
export function getPositionAt({ from, to }: NodeMove, progress: number): XYPosition {
  if (progress >= 1) {
    return to;
  }
  const eased = easeOutCubic(progress);
  return { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased };
}

/**
 * Puts each moving node where it is at `progress` of its move. A node is moved only while it is still
 * where the animation put it, `lastPositions`, or where its move starts when it has not been put
 * anywhere yet: a node that something else moved or replaced since, such as a drag or a new layout,
 * is left as it is and its position is missing from the result, so the animation lets it go.
 * Returns `nodes` itself when no node moves.
 */
export function animateNodesTo<T extends Node>(
  nodes: T[],
  moves: ReadonlyMap<string, NodeMove>,
  lastPositions: ReadonlyMap<string, XYPosition>,
  progress: number
): NodeMovesFrame<T> {
  const positions = new Map<string, XYPosition>();
  let hasMoved = false;
  const movedNodes = nodes.map((node) => {
    const move = moves.get(node.id);
    if (!move) {
      return node;
    }
    const expected = lastPositions.get(node.id) ?? move.from;
    if (!isSamePosition(node.position, expected)) {
      return node;
    }
    const position = getPositionAt(move, progress);
    positions.set(node.id, position);
    if (isSamePosition(position, node.position)) {
      return node;
    }
    hasMoved = true;
    return { ...node, position };
  });
  return { nodes: hasMoved ? movedNodes : nodes, positions };
}
