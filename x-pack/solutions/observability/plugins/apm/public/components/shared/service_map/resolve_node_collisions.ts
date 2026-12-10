/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node, XYPosition } from '@xyflow/react';
import {
  GROUP_BOX_HEADER_HEIGHT,
  GROUP_BOX_PADDING,
  NODE_COLLISION_GAP,
} from '../../../../common/service_map/constants';

export interface ResolveNodeCollisionsOptions {
  /** Space kept between two nodes (px). */
  gap?: number;
  /** Two nodes that overlap by this much or less on either axis (px) are left as they are. */
  overlapThreshold?: number;
  /** Most passes over the nodes of one area. Some overlap can be left when it is reached. */
  maxIterations?: number;
}

const DEFAULT_OPTIONS: Required<ResolveNodeCollisionsOptions> = {
  gap: NODE_COLLISION_GAP,
  overlapThreshold: 0.5,
  maxIterations: 50,
};

type Axis = 'x' | 'y';

/** The rectangle of a node while collisions are resolved. */
interface Box {
  node: Node;
  x: number;
  y: number;
  width: number;
  height: number;
  /** A dropped node pushes the others away but does not move itself. */
  isPinned: boolean;
}

/** Where the boxes that get pushed have to stay, in the coordinates of their area. */
interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const SIZE_BY_AXIS = { x: 'width', y: 'height' } as const;

/** Size React Flow measured, or the size set on the node, such as that of an open group's box. */
function getNodeSize({ measured, width, height }: Node): { width: number; height: number } | null {
  const nodeWidth = measured?.width ?? width;
  const nodeHeight = measured?.height ?? height;
  return nodeWidth && nodeHeight ? { width: nodeWidth, height: nodeHeight } : null;
}

function toBoxes(nodes: Node[], droppedNodeIds: ReadonlySet<string>): Box[] {
  return nodes.flatMap((node) => {
    const size = getNodeSize(node);
    // A node that is not measured yet has no size to collide with.
    return size ? [{ node, ...node.position, ...size, isPinned: droppedNodeIds.has(node.id) }] : [];
  });
}

/** Distance from the center of the first box to that of the second on the axis (px). */
function getCenterDistance(first: Box, second: Box, axis: Axis): number {
  const size = SIZE_BY_AXIS[axis];
  return second[axis] + second[size] / 2 - (first[axis] + first[size] / 2);
}

/**
 * How far the two boxes would have to move apart on the axis to keep the gap (px). This runs for
 * every pair on every pass, so it returns a plain number and allocates nothing.
 */
function getOverlap(first: Box, second: Box, axis: Axis, gap: number): number {
  const size = SIZE_BY_AXIS[axis];
  return (first[size] + second[size]) / 2 + gap - Math.abs(getCenterDistance(first, second, axis));
}

function isOverlapping(
  first: Box,
  second: Box,
  { gap, overlapThreshold }: Required<ResolveNodeCollisionsOptions>
): boolean {
  return (
    getOverlap(first, second, 'x', gap) > overlapThreshold &&
    getOverlap(first, second, 'y', gap) > overlapThreshold
  );
}

function clampToBounds(box: Box, bounds: Bounds | undefined): void {
  if (!bounds) {
    return;
  }
  // A box bigger than the area stays at its top left, where the area starts.
  box.x = Math.max(bounds.minX, Math.min(box.x, bounds.maxX - box.width));
  box.y = Math.max(bounds.minY, Math.min(box.y, bounds.maxY - box.height));
}

/** Share of the overlap each box moves: a pinned box does not move, so the other moves all of it. */
function getShares(first: Box, second: Box): [number, number] {
  if (first.isPinned) {
    return [0, 1];
  }
  if (second.isPinned) {
    return [1, 0];
  }
  return [0.5, 0.5];
}

/** Moves the box along the axis, as far as the bounds let it, and returns how far it went (px). */
function moveBy(box: Box, axis: Axis, delta: number, bounds: Bounds | undefined): number {
  const from = box[axis];
  box[axis] += delta;
  clampToBounds(box, bounds);
  return Math.abs(box[axis] - from);
}

/**
 * Pushes the two boxes apart along the axis, away from each other, by their overlap. A pinned box
 * does not move, and what a wall stops one box from moving, the other moves.
 */
function pushApart(
  first: Box,
  second: Box,
  axis: Axis,
  gap: number,
  bounds: Bounds | undefined
): void {
  const amount = getOverlap(first, second, axis, gap);
  // Away from each other; boxes at the same place on the axis move the second one forward.
  const direction = getCenterDistance(first, second, axis) >= 0 ? 1 : -1;
  const [firstShare, secondShare] = getShares(first, second);
  const firstMoved =
    firstShare > 0 ? moveBy(first, axis, -direction * amount * firstShare, bounds) : 0;
  const secondMoved =
    secondShare > 0 ? moveBy(second, axis, direction * (amount - firstMoved), bounds) : 0;
  const rest = amount - firstMoved - secondMoved;
  if (firstShare > 0 && rest > 0) {
    moveBy(first, axis, -direction * rest, bounds);
  }
}

function fitsInBounds(box: Box, axis: Axis, position: number, bounds: Bounds): boolean {
  const [min, max] = axis === 'x' ? [bounds.minX, bounds.maxX] : [bounds.minY, bounds.maxY];
  return position >= min && position + box[SIZE_BY_AXIS[axis]] <= max;
}

/**
 * Moves `mover` the shortest way that clears `fixed` and keeps it inside the bounds: right before
 * or right after `fixed` on either axis, which is either away from it or past it, to its other
 * side. On a tie, the first axis of `axes` wins, then the way away from `fixed`. Returns false,
 * without moving it, when no such place fits.
 */
function moveClearOf(
  mover: Box,
  fixed: Box,
  axes: readonly [Axis, Axis],
  gap: number,
  bounds: Bounds
): boolean {
  let best: { axis: Axis; position: number; distance: number } | undefined;
  for (const axis of axes) {
    const before = fixed[axis] - gap - mover[SIZE_BY_AXIS[axis]];
    const after = fixed[axis] + fixed[SIZE_BY_AXIS[axis]] + gap;
    const isAfter = getCenterDistance(fixed, mover, axis) >= 0;
    for (const position of isAfter ? [after, before] : [before, after]) {
      const distance = Math.abs(position - mover[axis]);
      if (fitsInBounds(mover, axis, position, bounds) && (!best || distance < best.distance)) {
        best = { axis, position, distance };
      }
    }
  }
  if (!best) {
    return false;
  }
  mover[best.axis] = best.position;
  clampToBounds(mover, bounds);
  return true;
}

/**
 * Separates two boxes inside an open group's box. Pushing straight apart can run into a wall: then
 * a box next to a dropped one goes the shortest way that fits, past the dropped box if it has to,
 * and two boxes that were not dropped try the other axis, then the same as a dropped and a pushed
 * one. When nothing fits, such as in a full box, they are pushed as far as the walls let them.
 */
function separateWithinBounds(
  first: Box,
  second: Box,
  axis: Axis,
  bounds: Bounds,
  options: Required<ResolveNodeCollisionsOptions>
): void {
  const { gap } = options;
  const otherAxis: Axis = axis === 'x' ? 'y' : 'x';
  // Both first and second can't be pinned at the same time, such case is dropped in `resolveCollisionsInArea` before calling this function.
  const isPairPinned = first.isPinned || second.isPinned;
  if (isPairPinned) {
    const [fixed, mover] = first.isPinned ? [first, second] : [second, first];
    if (moveClearOf(mover, fixed, [axis, otherAxis], gap, bounds)) {
      return;
    }
  }

  pushApart(first, second, axis, gap, bounds);
  if (isOverlapping(first, second, options)) {
    pushApart(first, second, otherAxis, gap, bounds);
  }
  if (!isPairPinned && isOverlapping(first, second, options)) {
    moveClearOf(second, first, [axis, otherAxis], gap, bounds);
  }
}

/**
 * Pushes overlapping boxes apart, in place: each pair along the axis it overlaps less on, which is
 * the shorter way out, and again until none overlap or `maxIterations` passes are done. Inside
 * `bounds`, a box that a wall stops goes another way; see `separateWithinBounds`.
 */
function resolveCollisionsInArea(
  boxes: Box[],
  options: Required<ResolveNodeCollisionsOptions>,
  bounds?: Bounds
): void {
  const { gap, overlapThreshold, maxIterations } = options;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    let hasPushed = false;

    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const first = boxes[i];
        const second = boxes[j];
        // Two dropped nodes stay where the user put them, even on top of each other.
        if (first.isPinned && second.isPinned) {
          continue;
        }

        const overlapX = getOverlap(first, second, 'x', gap);
        if (overlapX <= overlapThreshold) {
          continue;
        }
        const overlapY = getOverlap(first, second, 'y', gap);
        if (overlapY <= overlapThreshold) {
          continue;
        }

        hasPushed = true;
        const axis: Axis = overlapX < overlapY ? 'x' : 'y';
        if (bounds) {
          separateWithinBounds(first, second, axis, bounds, options);
        } else {
          pushApart(first, second, axis, gap, bounds);
        }
      }
    }

    if (!hasPushed) {
      return;
    }
  }
}

/** Inside of an open group's box, below its header: its members are not pushed out of it. */
function getGroupBoxInnerBounds({ width, height }: { width: number; height: number }): Bounds {
  return {
    minX: GROUP_BOX_PADDING,
    minY: GROUP_BOX_PADDING + GROUP_BOX_HEADER_HEIGHT,
    maxX: width - GROUP_BOX_PADDING,
    maxY: height - GROUP_BOX_PADDING,
  };
}

/**
 * Pushes the nodes that overlap apart, so that each has `gap` px of space around it, and returns the
 * nodes with their new positions; `nodes` itself when none had to move. Dropped nodes stay where
 * they are and only the others move.
 *
 * Each area is resolved on its own, and only an area that holds a dropped node: the top level, where
 * the box of an open group is one rectangle that takes its members with it, and the inside of each
 * open group. Overlaps in the other areas are left as they are, so nothing moves away from the drop.
 * A member is only compared with the members of its own box, and one that is pushed stays inside the
 * box, below its header: when a wall is in the way, it goes the shortest way that fits, past the
 * dropped member if it has to. A dropped member can stay where it is, the header included.
 *
 * Hidden nodes and nodes React Flow has not measured yet are left out.
 */
export function resolveNodeCollisions<T extends Node>(
  nodes: T[],
  droppedNodeIds: ReadonlySet<string>,
  options: ResolveNodeCollisionsOptions = {}
): T[] {
  const resolvedOptions = { ...DEFAULT_OPTIONS, ...options };
  const nodesById = new Map(nodes.map((node) => [node.id, node] as const));
  // As in the layout, a node is a member only when its box is on the map.
  const getBoxId = ({ parentId }: T): string | undefined =>
    parentId && nodesById.has(parentId) ? parentId : undefined;

  let hasDroppedTopLevelNode = false;
  const boxIdsWithDroppedMembers = new Set<string>();
  for (const id of droppedNodeIds) {
    const droppedNode = nodesById.get(id);
    if (!droppedNode) {
      continue;
    }
    const boxId = getBoxId(droppedNode);
    if (boxId) {
      boxIdsWithDroppedMembers.add(boxId);
    } else {
      hasDroppedTopLevelNode = true;
    }
  }

  const topLevelNodes: T[] = [];
  const membersByBoxId = new Map<string, T[]>();
  for (const node of nodes) {
    if (node.hidden) {
      continue;
    }
    const boxId = getBoxId(node);
    if (!boxId) {
      if (hasDroppedTopLevelNode) {
        topLevelNodes.push(node);
      }
      continue;
    }
    if (!boxIdsWithDroppedMembers.has(boxId)) {
      continue;
    }
    const members = membersByBoxId.get(boxId);
    if (members) {
      members.push(node);
    } else {
      membersByBoxId.set(boxId, [node]);
    }
  }

  const newPositions = new Map<string, XYPosition>();
  const resolveArea = (areaNodes: T[], bounds?: Bounds): void => {
    const boxes = toBoxes(areaNodes, droppedNodeIds);
    resolveCollisionsInArea(boxes, resolvedOptions, bounds);
    for (const { node, x, y } of boxes) {
      if (x !== node.position.x || y !== node.position.y) {
        newPositions.set(node.id, { x, y });
      }
    }
  };

  resolveArea(topLevelNodes);
  for (const [boxId, members] of membersByBoxId) {
    const box = nodesById.get(boxId);
    const boxSize = box && !box.hidden ? getNodeSize(box) : null;
    if (boxSize) {
      resolveArea(members, getGroupBoxInnerBounds(boxSize));
    }
  }

  if (newPositions.size === 0) {
    return nodes;
  }
  return nodes.map((node) => {
    const position = newPositions.get(node.id);
    return position ? { ...node, position } : node;
  });
}
