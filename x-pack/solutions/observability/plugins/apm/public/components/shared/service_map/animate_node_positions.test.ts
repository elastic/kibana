/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node, XYPosition } from '@xyflow/react';
import {
  easeOutCubic,
  getNodeMoves,
  getPositionAt,
  animateNodesTo,
  type NodeMove,
} from './animate_node_positions';

const createNode = (id: string, x: number, y: number): Node => ({
  id,
  position: { x, y },
  data: {},
});

const NO_POSITIONS: ReadonlyMap<string, XYPosition> = new Map();

describe('easeOutCubic', () => {
  it('starts at 0 and ends at 1', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
  });

  it('is past the middle halfway through, as it slows down towards the end', () => {
    expect(easeOutCubic(0.5)).toBe(0.875);
  });

  it('clamps progress outside 0 to 1', () => {
    expect(easeOutCubic(-1)).toBe(0);
    expect(easeOutCubic(2)).toBe(1);
  });
});

describe('getNodeMoves', () => {
  it('returns a move for each node whose position changes', () => {
    const current = [createNode('a', 0, 0), createNode('b', 100, 0), createNode('c', 200, 0)];
    const target = [current[0], createNode('b', 150, 20), current[2]];

    expect(getNodeMoves(current, target)).toEqual(
      new Map([['b', { from: { x: 100, y: 0 }, to: { x: 150, y: 20 } }]])
    );
  });

  it('leaves out nodes that are only in one of the lists', () => {
    const current = [createNode('a', 0, 0)];
    const target = [createNode('a', 0, 0), createNode('new', 10, 10)];

    expect(getNodeMoves(current, target).size).toBe(0);
  });
});

describe('getPositionAt', () => {
  const move: NodeMove = { from: { x: 0, y: 100 }, to: { x: 80, y: 20 } };

  it('is at the start at 0 and exactly at the end at 1', () => {
    expect(getPositionAt(move, 0)).toEqual({ x: 0, y: 100 });
    expect(getPositionAt(move, 1)).toBe(move.to);
    expect(getPositionAt(move, 1.5)).toBe(move.to);
  });

  it('follows the easing in between', () => {
    expect(getPositionAt(move, 0.5)).toEqual({ x: 70, y: 30 });
  });
});

describe('animateNodesTo', () => {
  const moves = new Map<string, NodeMove>([
    ['a', { from: { x: 0, y: 0 }, to: { x: 80, y: 0 } }],
    ['b', { from: { x: 0, y: 100 }, to: { x: 0, y: 180 } }],
  ]);

  it('moves the nodes that move and keeps the others as they are', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 0, 100), createNode('c', 300, 300)];

    const frame = animateNodesTo(nodes, moves, NO_POSITIONS, 0.5);

    expect(frame.nodes[0].position).toEqual({ x: 70, y: 0 });
    expect(frame.nodes[1].position).toEqual({ x: 0, y: 170 });
    expect(frame.nodes[2]).toBe(nodes[2]);
    expect(frame.positions).toEqual(
      new Map([
        ['a', { x: 70, y: 0 }],
        ['b', { x: 0, y: 170 }],
      ])
    );
  });

  it('puts the nodes exactly at the end of their moves at the end', () => {
    const nodes = [createNode('a', 70, 0), createNode('b', 0, 170)];
    const lastPositions = new Map([
      ['a', { x: 70, y: 0 }],
      ['b', { x: 0, y: 170 }],
    ]);

    const frame = animateNodesTo(nodes, moves, lastPositions, 1);

    expect(frame.nodes.map(({ position }) => position)).toEqual([
      { x: 80, y: 0 },
      { x: 0, y: 180 },
    ]);
  });

  it('lets go of a node that something else moved since the last frame', () => {
    // `b` was dragged away from where the animation put it
    const nodes = [createNode('a', 70, 0), createNode('b', 500, 500)];
    const lastPositions = new Map([
      ['a', { x: 70, y: 0 }],
      ['b', { x: 0, y: 170 }],
    ]);

    const frame = animateNodesTo(nodes, moves, lastPositions, 1);

    expect(frame.nodes[0].position).toEqual({ x: 80, y: 0 });
    expect(frame.nodes[1]).toBe(nodes[1]);
    expect(frame.positions.has('b')).toBe(false);
  });

  it('lets go of a node that is not where its move starts on the first frame', () => {
    // A new layout replaced the nodes before the first frame
    const nodes = [createNode('a', 400, 400), createNode('b', 0, 100)];

    const frame = animateNodesTo(nodes, moves, NO_POSITIONS, 0.5);

    expect(frame.nodes[0]).toBe(nodes[0]);
    expect([...frame.positions.keys()]).toEqual(['b']);
  });

  it('returns the same nodes when none moves', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 0, 100)];

    const frame = animateNodesTo(nodes, moves, NO_POSITIONS, 0);

    expect(frame.nodes).toBe(nodes);
    expect(frame.positions.size).toBe(2);
  });
});
