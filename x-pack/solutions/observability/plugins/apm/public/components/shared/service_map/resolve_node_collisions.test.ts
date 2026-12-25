/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node } from '@xyflow/react';
import {
  GROUP_BOX_HEADER_HEIGHT,
  GROUP_BOX_PADDING,
  NODE_COLLISION_GAP,
} from '../../../../common/service_map/constants';
import { resolveNodeCollisions } from './resolve_node_collisions';

const NODE_SIZE = { width: 100, height: 50 };
const OVERLAP_THRESHOLD = 0.5;

const createNode = (id: string, x: number, y: number, overrides: Partial<Node> = {}): Node => ({
  id,
  position: { x, y },
  data: {},
  measured: NODE_SIZE,
  ...overrides,
});

/** An open group's box: the layout sets its size on the node. */
const createBox = (id: string, x: number, y: number, width: number, height: number): Node =>
  createNode(id, x, y, { width, height, measured: { width, height } });

const createMember = (
  id: string,
  boxId: string,
  x: number,
  y: number,
  overrides: Partial<Node> = {}
): Node => createNode(id, x, y, { parentId: boxId, extent: 'parent', ...overrides });

const getPosition = (nodes: Node[], id: string) => nodes.find((node) => node.id === id)?.position;

/** Pairs of nodes that are closer than the gap on both axes. */
const getOverlappingPairs = (nodes: Node[]): Array<[string, string]> => {
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const { position: first } = nodes[i];
      const { position: second } = nodes[j];
      const overlapX = NODE_SIZE.width + NODE_COLLISION_GAP - Math.abs(second.x - first.x);
      const overlapY = NODE_SIZE.height + NODE_COLLISION_GAP - Math.abs(second.y - first.y);
      if (overlapX > OVERLAP_THRESHOLD && overlapY > OVERLAP_THRESHOLD) {
        pairs.push([nodes[i].id, nodes[j].id]);
      }
    }
  }
  return pairs;
};

const NO_DROPPED_NODES: ReadonlySet<string> = new Set();

describe('resolveNodeCollisions', () => {
  it('returns the same nodes when none overlap', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 200, 0), createNode('c', 0, 200)];

    expect(resolveNodeCollisions(nodes, new Set(['a']))).toBe(nodes);
  });

  it('leaves nodes that are exactly the gap apart', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', NODE_SIZE.width + NODE_COLLISION_GAP, 0)];

    expect(resolveNodeCollisions(nodes, new Set(['a']))).toBe(nodes);
  });

  it('leaves overlaps as they are when no node was dropped', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 90, 10)];

    expect(resolveNodeCollisions(nodes, NO_DROPPED_NODES)).toBe(nodes);
  });

  it('ignores dropped ids that are not on the map', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 90, 10)];

    expect(resolveNodeCollisions(nodes, new Set(['gone']))).toBe(nodes);
  });

  it('pushes two nodes apart along the line between their centres, each by half', () => {
    // The centres are 58 px apart on x and 20 px on y. They are clear on x, with the gap, once that
    // doubles to 116 x 40 px. The node dropped far away makes the area resolve.
    const nodes = [createNode('a', 0, 0), createNode('b', 58, 20), createNode('dropped', 500, 500)];

    const result = resolveNodeCollisions(nodes, new Set(['dropped']));

    expect(getPosition(result, 'a')).toEqual({ x: -29, y: -10 });
    expect(getPosition(result, 'b')).toEqual({ x: 87, y: 30 });
  });

  it('keeps the dropped node where it is and pushes the other one the whole way', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 58, 20)];

    const droppedFirst = resolveNodeCollisions(nodes, new Set(['a']));
    expect(droppedFirst[0]).toBe(nodes[0]);
    expect(getPosition(droppedFirst, 'b')).toEqual({ x: 116, y: 40 });

    const droppedSecond = resolveNodeCollisions(nodes, new Set(['b']));
    expect(droppedSecond[1]).toBe(nodes[1]);
    expect(getPosition(droppedSecond, 'a')).toEqual({ x: -58, y: -20 });
  });

  it('clears the axis that needs less of the line between the centres', () => {
    // The centres are 20 px apart on x and 33 px on y: doubling that clears y, with the gap
    const nodes = [createNode('dropped', 0, 0), createNode('b', 20, 33)];

    const result = resolveNodeCollisions(nodes, new Set(['dropped']));

    expect(getPosition(result, 'b')).toEqual({ x: 40, y: 66 });
  });

  it('pushes straight along an axis when the centres are level on the other', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 0, 40), createNode('dropped', 500, 500)];

    const result = resolveNodeCollisions(nodes, new Set(['dropped']));

    expect(getPosition(result, 'a')).toEqual({ x: 0, y: -13 });
    expect(getPosition(result, 'b')).toEqual({ x: 0, y: 53 });
  });

  it('pushes a node with the same centre as the dropped one along the axis they overlap less on', () => {
    // Overlap with the gap: 116 px on x, 66 px on y
    const nodes = [createNode('dropped', 0, 0), createNode('b', 0, 0)];

    const result = resolveNodeCollisions(nodes, new Set(['dropped']));

    expect(getPosition(result, 'b')).toEqual({ x: 0, y: 66 });
  });

  it('keeps dropped nodes where they are, even on top of each other', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 10, 10), createNode('c', 20, 0)];

    const result = resolveNodeCollisions(nodes, new Set(['a', 'b']));

    expect(result[0]).toBe(nodes[0]);
    expect(result[1]).toBe(nodes[1]);
    expect(getOverlappingPairs(result)).toEqual([['a', 'b']]);
  });

  it('only returns new objects for the nodes that moved', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 90, 10), createNode('c', 500, 500)];

    const result = resolveNodeCollisions(nodes, new Set(['a']));

    expect(result).not.toBe(nodes);
    expect(result[0]).toBe(nodes[0]);
    expect(result[1]).not.toBe(nodes[1]);
    expect(result[2]).toBe(nodes[2]);
  });

  it('pushes apart nodes that are packed together', () => {
    const nodes = Array.from({ length: 49 }, (_, index) =>
      createNode(`node-${index}`, (index % 7) * 10, Math.floor(index / 7) * 10)
    );

    const result = resolveNodeCollisions(nodes, new Set(['node-24']), {
      maxIterations: 1000,
    });

    expect(getOverlappingPairs(result)).toEqual([]);
    expect(getPosition(result, 'node-24')).toEqual({ x: 30, y: 30 });
  });

  it('stops after maxIterations passes', () => {
    // Pushing `b` away from `a` makes it overlap `c`, and pushing it away from `c` brings it back on `a`
    const nodes = [createNode('a', 0, 0), createNode('b', 90, 0), createNode('c', 200, 0)];

    const afterOnePass = resolveNodeCollisions(nodes, new Set(['a']), { maxIterations: 1 });
    expect(getPosition(afterOnePass, 'b')).toEqual({ x: 100, y: 0 });
    expect(getPosition(afterOnePass, 'c')).toEqual({ x: 216, y: 0 });
    expect(getOverlappingPairs(afterOnePass)).toEqual([['a', 'b']]);

    expect(getOverlappingPairs(resolveNodeCollisions(nodes, new Set(['a'])))).toEqual([]);
  });

  it('does not move anything with no passes', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 90, 10)];

    expect(resolveNodeCollisions(nodes, new Set(['a']), { maxIterations: 0 })).toBe(nodes);
  });

  it('uses the gap from the options', () => {
    const nodes = [createNode('a', 0, 0), createNode('b', 70, 20)];

    const result = resolveNodeCollisions(nodes, new Set(['a']), { gap: 40 });

    expect(getPosition(result, 'b')).toEqual({ x: 140, y: 40 });
  });

  it('leaves out hidden nodes', () => {
    const nodes = [
      createNode('a', 0, 0),
      createNode('hidden', 10, 10, { hidden: true }),
      createNode('b', 300, 0),
    ];

    expect(resolveNodeCollisions(nodes, new Set(['a']))).toBe(nodes);
  });

  it('leaves out nodes that are not measured yet', () => {
    const nodes = [
      createNode('a', 0, 0),
      createNode('unmeasured', 10, 10, { measured: undefined }),
    ];

    expect(resolveNodeCollisions(nodes, new Set(['a']))).toBe(nodes);
  });

  it('uses the size set on a node that is not measured yet', () => {
    const nodes = [
      createNode('a', 0, 0),
      createNode('b', 58, 20, { measured: undefined, width: 100, height: 50 }),
    ];

    const result = resolveNodeCollisions(nodes, new Set(['a']));

    expect(getPosition(result, 'b')).toEqual({ x: 116, y: 40 });
  });

  describe('open groups', () => {
    const BOX_WIDTH = 400;
    const BOX_HEIGHT = 300;
    const INNER_MIN_Y = GROUP_BOX_PADDING + GROUP_BOX_HEADER_HEIGHT;

    it('pushes the box of an open group as one rectangle, with its members in it', () => {
      const nodes = [
        createNode('dropped', 0, 0),
        createBox('box', 40, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('member', 'box', GROUP_BOX_PADDING, INNER_MIN_Y),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      // The centres are 190 px apart on x and 125 px on y. With the gap, the box is clear on x once it
      // moves 76 px right, which takes it 50 px down.
      expect(getPosition(result, 'box')).toEqual({ x: 116, y: 50 });
      expect(result[2]).toBe(nodes[2]);
    });

    it('compares members only with the members of their own box', () => {
      const nodes = [
        // At the same coordinates as the member, but the member's are relative to its box
        createNode('outside', GROUP_BOX_PADDING, INNER_MIN_Y),
        createBox('box', 1000, 1000, BOX_WIDTH, BOX_HEIGHT),
        createMember('member', 'box', GROUP_BOX_PADDING, INNER_MIN_Y),
      ];

      expect(resolveNodeCollisions(nodes, new Set(['outside']))).toBe(nodes);
    });

    it('pushes apart the members of a box, keeping the dropped one where it is', () => {
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('dropped', 'box', 100, 100),
        createMember('member', 'box', 158, 120),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(result[0]).toBe(nodes[0]);
      expect(result[1]).toBe(nodes[1]);
      expect(getPosition(result, 'member')).toEqual({ x: 216, y: 140 });
    });

    it('pushes a member that a side of the box stops along the other axis', () => {
      // Overlap with the gap: 46 px on x, 56 px on y. Along the line between the centres, the member
      // would go past the side: from where it was, it goes down instead.
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('dropped', 'box', 200, 90),
        createMember('member', 'box', 270, 100),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(getPosition(result, 'member')).toEqual({ x: 270, y: 156 });
    });

    it('pushes a member that the header stops past the dropped member', () => {
      // Overlap with the gap: 116 px on x, 46 px on y, with the member above the dropped one. Going
      // up would put it under the header, and going past the dropped member (86 px) is shorter
      // than going to its right (116 px).
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('dropped', 'box', 100, 100),
        createMember('member', 'box', 100, 80),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(getPosition(result, 'member')).toEqual({ x: 100, y: 166 });
    });

    it('pushes a member out of a corner the shortest way past the dropped member', () => {
      // Drawn service nodes are about 95 x 122 px. Both ways away from the dropped member are
      // walls, and going past it is 149 px on either axis: the axis with less overlap wins.
      const SERVICE_SIZE = { width: 95, height: 122 };
      const nodes = [
        createBox('box', 0, 0, 808, 576),
        createMember('member', 'box', GROUP_BOX_PADDING, INNER_MIN_Y, { measured: SERVICE_SIZE }),
        createMember('dropped', 'box', 62, 83, { measured: SERVICE_SIZE }),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(result[2]).toBe(nodes[2]);
      expect(getPosition(result, 'member')).toEqual({ x: 173, y: INNER_MIN_Y });
    });

    it('pushes a member out of a corner along the axis that is the shorter way', () => {
      // Going past the dropped member is 74 px down or 132 px to the right
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('member', 'box', GROUP_BOX_PADDING, INNER_MIN_Y),
        createMember('dropped', 'box', 40, 80),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(getPosition(result, 'member')).toEqual({ x: GROUP_BOX_PADDING, y: 146 });
    });

    it('leaves a member where it is when there is no room for it in the box', () => {
      // The inside of the box is 112 x 74 px, too small for two members side by side
      const nodes = [
        createBox('box', 0, 0, 160, 170),
        createMember('member', 'box', GROUP_BOX_PADDING, INNER_MIN_Y),
        createMember('dropped', 'box', 30, 80),
      ];

      expect(resolveNodeCollisions(nodes, new Set(['dropped']))).toBe(nodes);
    });

    it('moves the other member of a pushed pair the whole way when a wall stops one of them', () => {
      // Neither member of the pair was dropped: the one in the top left corner cannot move up or
      // left, so the other moves the whole way, 76 px right and 38 px down.
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('a', 'box', GROUP_BOX_PADDING, INNER_MIN_Y),
        createMember('b', 'box', 64, 92),
        createMember('dropped', 'box', 270, 220),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(result[1]).toBe(nodes[1]);
      expect(getPosition(result, 'b')).toEqual({ x: 140, y: 130 });
      expect(result[3]).toBe(nodes[3]);
    });

    it('leaves a member that was dropped on the header there', () => {
      const nodes = [
        createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('dropped', 'box', 100, 10),
        createMember('member', 'box', 100, INNER_MIN_Y),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(result[1]).toBe(nodes[1]);
      expect(getPosition(result, 'member')).toEqual({ x: 100, y: 76 });
    });

    it('only resolves the top level when a node at the top level is dropped', () => {
      const nodes = [
        createNode('dropped', 0, 0),
        createNode('top', 58, 20),
        createBox('box', 1000, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('first', 'box', 100, 100),
        createMember('second', 'box', 190, 110),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(getPosition(result, 'top')).toEqual({ x: 116, y: 40 });
      expect(result[3]).toBe(nodes[3]);
      expect(result[4]).toBe(nodes[4]);
    });

    it('only resolves the inside of its box when a member is dropped', () => {
      const nodes = [
        createNode('a', 0, 0),
        createNode('b', 90, 10),
        createBox('box', 1000, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('dropped', 'box', 100, 100),
        createMember('member', 'box', 158, 120),
        createBox('other', 1000, 500, BOX_WIDTH, BOX_HEIGHT),
        createMember('third', 'other', 100, 100),
        createMember('fourth', 'other', 190, 110),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped']));

      expect(getPosition(result, 'member')).toEqual({ x: 216, y: 140 });
      for (const index of [0, 1, 2, 3, 5, 6, 7]) {
        expect(result[index]).toBe(nodes[index]);
      }
    });

    it('resolves every area that holds a dropped node', () => {
      const nodes = [
        createNode('dropped', 0, 0),
        createNode('top', 58, 20),
        createBox('box', 1000, 0, BOX_WIDTH, BOX_HEIGHT),
        createMember('droppedMember', 'box', 100, 100),
        createMember('member', 'box', 158, 120),
      ];

      const result = resolveNodeCollisions(nodes, new Set(['dropped', 'droppedMember']));

      expect(getPosition(result, 'top')).toEqual({ x: 116, y: 40 });
      expect(getPosition(result, 'member')).toEqual({ x: 216, y: 140 });
    });

    it('leaves out the members of a hidden box', () => {
      const nodes = [
        { ...createBox('box', 0, 0, BOX_WIDTH, BOX_HEIGHT), hidden: true },
        createMember('first', 'box', 100, 100),
        createMember('second', 'box', 110, 110),
      ];

      expect(resolveNodeCollisions(nodes, new Set(['first']))).toBe(nodes);
    });
  });
});
