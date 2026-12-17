/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ASIDE_GAP, GRID_SIZE, NODE_SEPARATION, RANK_SEPARATION } from './constants';
import { layoutGraph } from './layout_graph';
import type { CanvasEdge, CanvasNode } from './types';

const node = (id: string): CanvasNode => ({ id, type: 'card', data: {} });
const edge = (source: string, target: string): CanvasEdge => ({
  id: `${source}-${target}`,
  source,
  target,
});

describe('layoutGraph', () => {
  it('places a chain left to right with increasing x', () => {
    const laidOut = layoutGraph(
      [node('a'), node('b'), node('c')],
      [edge('a', 'b'), edge('b', 'c')],
      {
        getNodeSize: () => ({ width: 100, height: 40 }),
      }
    );

    const [a, b, c] = ['a', 'b', 'c'].map((id) => laidOut.find((n) => n.id === id));

    expect(a?.position.x).toBeLessThan(b?.position.x ?? NaN);
    expect(b?.position.x).toBeLessThan(c?.position.x ?? NaN);
  });

  it('places a chain top to bottom with increasing y when direction is TB', () => {
    const laidOut = layoutGraph([node('a'), node('b')], [edge('a', 'b')], {
      direction: 'TB',
      getNodeSize: () => ({ width: 100, height: 40 }),
    });

    const [a, b] = ['a', 'b'].map((id) => laidOut.find((n) => n.id === id));

    expect(a?.position.y).toBeLessThan(b?.position.y ?? NaN);
  });

  it('uses the injected size so a taller node gets more vertical room', () => {
    const laidOut = layoutGraph(
      [node('parent'), node('tall'), node('short')],
      [edge('parent', 'tall'), edge('parent', 'short')],
      {
        getNodeSize: ({ id }) => ({ width: 100, height: id === 'tall' ? 200 : 40 }),
      }
    );

    const tall = laidOut.find((n) => n.id === 'tall');
    const short = laidOut.find((n) => n.id === 'short');
    const tallCenterY = (tall?.position.y ?? NaN) + 200 / 2;
    const shortCenterY = (short?.position.y ?? NaN) + 40 / 2;

    expect(Math.abs(tallCenterY - shortCenterY)).toBeGreaterThanOrEqual((200 + 40) / 2);
  });

  it('returns every input node exactly once', () => {
    const nodes = [node('a'), node('b'), node('c'), node('lonely')];
    const laidOut = layoutGraph(nodes, [edge('a', 'b'), edge('a', 'c')], {
      getNodeSize: () => ({ width: 100, height: 40 }),
    });

    expect(laidOut.map((n) => n.id).sort()).toEqual(['a', 'b', 'c', 'lonely']);
  });

  it('ignores edges that reference unknown nodes', () => {
    const laidOut = layoutGraph([node('a')], [edge('a', 'ghost')], {
      getNodeSize: () => ({ width: 100, height: 40 }),
    });

    expect(laidOut.map((n) => n.id)).toEqual(['a']);
  });

  it('rankSeparation changes the horizontal distance between ranks and the default is unchanged', () => {
    const nodes = [node('a'), node('b')];
    const edges = [edge('a', 'b')];
    // Multiples of the grid size, so snapping does not blur the distance.
    const getNodeSize = () => ({ width: 96, height: 40 });
    const gap = (options: { rankSeparation?: number }) => {
      const [a, b] = layoutGraph(nodes, edges, { getNodeSize, ...options }).map(
        ({ position }) => position.x
      );
      return b - a - 96;
    };

    expect(gap({})).toBe(RANK_SEPARATION);
    expect(gap({ rankSeparation: undefined })).toBe(RANK_SEPARATION);
    expect(gap({ rankSeparation: 160 })).toBe(160);
    expect(gap({ rankSeparation: 24 })).toBe(24);
  });

  describe('alignment', () => {
    const centerY = ({ position }: { position: { y: number } }, height: number) =>
      position.y + height / 2;
    const centerX = ({ position }: { position: { x: number } }, width: number) =>
      position.x + width / 2;

    it('a straight chain keeps one center y for nodes of different heights (even and odd)', () => {
      // Even and odd heights, so a corner snapped to the grid would leave the centers apart.
      const heights: Record<string, number> = {
        a: 40,
        b: 123,
        c: 72,
        d: 183,
        e: 143,
        f: 60,
        g: 163,
      };
      const ids = Object.keys(heights);
      const laidOut = layoutGraph(
        ids.map(node),
        ids.slice(1).map((id, index) => edge(ids[index], id)),
        { getNodeSize: ({ id }) => ({ width: 100, height: heights[id] }) }
      );

      const centers = laidOut.map((laidOutNode) => centerY(laidOutNode, heights[laidOutNode.id]));

      expect(new Set(centers).size).toBe(1);
    });

    it('centers of nodes in the same rank share x', () => {
      const widths: Record<string, number> = { root: 100, narrow: 60, wide: 220, mid: 143 };
      const laidOut = layoutGraph(
        ['root', 'narrow', 'wide', 'mid'].map(node),
        [edge('root', 'narrow'), edge('root', 'wide'), edge('root', 'mid')],
        { getNodeSize: ({ id }) => ({ width: widths[id], height: 40 }) }
      );

      const centers = laidOut
        .filter(({ id }) => id !== 'root')
        .map((laidOutNode) => centerX(laidOutNode, widths[laidOutNode.id]));

      expect(new Set(centers).size).toBe(1);
    });

    it('keeps the chain on one center line for the sizes the trails graph uses', () => {
      // Heights of the rule/investigation (123), alerts/batch (183), connector (72), classification
      // with one alert (143) and decision with one alert (163) cards of the trails graph.
      const sizes: Array<[string, number, number]> = [
        ['rule', 300, 123],
        ['c1', 220, 72],
        ['alerts', 300, 183],
        ['c2', 220, 72],
        ['batch', 300, 183],
        ['c3', 220, 72],
        ['classification', 300, 143],
        ['c4', 220, 72],
        ['decision', 300, 163],
        ['c5', 220, 72],
        ['investigation', 300, 123],
      ];
      const dimensions = new Map(sizes.map(([id, width, height]) => [id, { width, height }]));
      const ids = sizes.map(([id]) => id);

      const laidOut = layoutGraph(
        ids.map(node),
        ids.slice(1).map((id, index) => edge(ids[index], id)),
        {
          rankSeparation: 60,
          getNodeSize: ({ id }) => dimensions.get(id) ?? { width: 0, height: 0 },
        }
      );

      const centers = laidOut.map((laidOutNode) =>
        centerY(laidOutNode, dimensions.get(laidOutNode.id)?.height ?? 0)
      );
      expect(new Set(centers).size).toBe(1);
    });

    it('snaps the center, not the corner, to the grid', () => {
      const [only] = layoutGraph([node('only')], [], {
        getNodeSize: () => ({ width: 100, height: 123 }),
      });

      expect(centerX(only, 100) % GRID_SIZE).toBe(0);
      expect(centerY(only, 123) % GRID_SIZE).toBe(0);
    });
  });

  describe('asides (side notes)', () => {
    interface Box {
      x: number;
      y: number;
      width: number;
      height: number;
    }

    const sizes: Record<string, { width: number; height: number }> = {
      a: { width: 100, height: 40 },
      b: { width: 200, height: 64 },
      c: { width: 100, height: 40 },
      note: { width: 120, height: 48 },
      note2: { width: 80, height: 32 },
      note3: { width: 60, height: 24 },
    };
    const getNodeSize = ({ id }: CanvasNode) => sizes[id] ?? { width: 100, height: 40 };
    const aside = (id: string, asideOf: string): CanvasNode => ({ ...node(id), asideOf });
    const positionsOf = (laidOut: ReturnType<typeof layoutGraph>) =>
      Object.fromEntries(laidOut.map(({ id, position }) => [id, position]));
    const boxOf = (laidOut: ReturnType<typeof layoutGraph>, id: string): Box => {
      const found = laidOut.find((laidOutNode) => laidOutNode.id === id);
      return { ...(found?.position ?? { x: NaN, y: NaN }), ...getNodeSize(node(id)) };
    };
    const overlaps = (first: Box, second: Box) =>
      first.x < second.x + second.width &&
      second.x < first.x + first.width &&
      first.y < second.y + second.height &&
      second.y < first.y + first.height;

    const chain = [node('a'), node('b'), node('c')];
    const chainEdges = [edge('a', 'b'), edge('b', 'c')];

    it('centers the aside horizontally on its anchor and puts it ASIDE_GAP above the anchor top', () => {
      const laidOut = layoutGraph([...chain, aside('note', 'b')], chainEdges, { getNodeSize });
      const anchor = boxOf(laidOut, 'b');
      const note = boxOf(laidOut, 'note');

      expect(note.x + note.width / 2).toBe(anchor.x + anchor.width / 2);
      expect(note.y + note.height).toBe(anchor.y - ASIDE_GAP);
    });

    it('computes exact numbers for a lone node and its note', () => {
      const laidOut = layoutGraph([node('b'), aside('note', 'b')], [], { getNodeSize });
      const { b, note } = positionsOf(laidOut);

      // b is alone: dagre centers it at (100, 32) -> snapped (104, 32) -> top-left (4, 0).
      expect(b).toEqual({ x: 4, y: 0 });
      // note: centered on x = 104 (left 44), bottom at 0 - ASIDE_GAP (top 0 - ASIDE_GAP - 48).
      expect(note).toEqual({ x: 44, y: -ASIDE_GAP - 48 });
    });

    it('places several asides of one anchor side by side, centered as a group on the anchor', () => {
      const laidOut = layoutGraph(
        [...chain, aside('note', 'b'), aside('note2', 'b'), aside('note3', 'b')],
        chainEdges,
        { getNodeSize }
      );
      const anchor = boxOf(laidOut, 'b');
      const boxes = ['note', 'note2', 'note3'].map((id) => boxOf(laidOut, id));
      const [first, second, third] = boxes;

      expect(second.x - (first.x + first.width)).toBe(NODE_SEPARATION);
      expect(third.x - (second.x + second.width)).toBe(NODE_SEPARATION);
      const groupLeft = first.x;
      const groupRight = third.x + third.width;
      expect((groupLeft + groupRight) / 2).toBe(anchor.x + anchor.width / 2);
      boxes.forEach((box) => expect(box.y + box.height).toBe(anchor.y - ASIDE_GAP));
    });

    it('moves an aside up in ASIDE_GAP steps while it overlaps another node', () => {
      const size = { width: 100, height: 40 };
      // Two siblings of one rank, NODE_SEPARATION apart; dagre puts `lower` at y 76, `upper` at y 4.
      const nodes = [node('root'), node('lower'), node('upper'), aside('note', 'lower')];
      const edges = [edge('root', 'lower'), edge('root', 'upper')];

      const laidOut = layoutGraph(nodes, edges, { getNodeSize: () => size });
      const { upper, lower, note } = positionsOf(laidOut);

      expect(upper).toEqual({ x: 182, y: 4 });
      expect(lower).toEqual({ x: 182, y: 76 });
      // Centered above `lower` it would sit at y -4 (bottom 36) and overlap `upper` (4 to 44); one
      // ASIDE_GAP step up clears it (bottom -4).
      expect(note).toEqual({ x: 182, y: 76 - ASIDE_GAP - 40 - ASIDE_GAP });
      expect(overlaps({ ...note, ...size }, { ...upper, ...size })).toBe(false);
    });

    it('moves all the asides of one anchor up together, so they stay on one line', () => {
      const size = { width: 100, height: 40 };
      const nodes = [
        node('root'),
        node('lower'),
        node('upper'),
        aside('note', 'lower'),
        aside('note2', 'lower'),
      ];
      const edges = [edge('root', 'lower'), edge('root', 'upper')];

      const laidOut = layoutGraph(nodes, edges, { getNodeSize: () => size });
      const { upper, note, note2 } = positionsOf(laidOut);

      // `upper` blocks both notes (they straddle the center of `lower`, as wide as `upper`).
      expect(note.y).toBe(note2.y);
      expect(note.y).toBe(76 - ASIDE_GAP - 40 - ASIDE_GAP);
      expect(overlaps({ ...note, ...size }, { ...upper, ...size })).toBe(false);
      expect(overlaps({ ...note2, ...size }, { ...upper, ...size })).toBe(false);
    });

    it('never leaves two asides overlapping when two anchors are close together', () => {
      const nodes = [
        node('root'),
        node('top'),
        node('bottom'),
        aside('note', 'top'),
        aside('note2', 'bottom'),
      ];
      const edges = [edge('root', 'top'), edge('root', 'bottom')];
      const laidOut = layoutGraph(nodes, edges, { getNodeSize });

      const boxes = ['root', 'top', 'bottom', 'note', 'note2'].map((id) => boxOf(laidOut, id));
      boxes.forEach((first, i) =>
        boxes.slice(i + 1).forEach((second) => expect(overlaps(first, second)).toBe(false))
      );
    });

    it('lays the node out like any other when its anchor is not in the graph', () => {
      const withGhost = layoutGraph([...chain, aside('note', 'ghost')], chainEdges, {
        getNodeSize,
      });
      const withPlain = layoutGraph([...chain, node('note')], chainEdges, { getNodeSize });

      expect(positionsOf(withGhost)).toEqual(positionsOf(withPlain));
    });

    it('lays the node out like any other when its anchor is itself an aside', () => {
      const nodes = [...chain, aside('note', 'b'), aside('note2', 'note')];
      const laidOut = layoutGraph(nodes, [...chainEdges, edge('note', 'note2')], { getNodeSize });
      const reference = layoutGraph(
        [...chain, aside('note', 'b'), node('note2')],
        [...chainEdges, edge('note', 'note2')],
        { getNodeSize }
      );

      expect(positionsOf(laidOut)).toEqual(positionsOf(reference));
      // note2 took a rank of its own like a plain node: it is not above `note`.
      const note = boxOf(laidOut, 'note');
      const note2 = boxOf(laidOut, 'note2');
      expect(note2.y + note2.height).not.toBe(note.y - ASIDE_GAP);
    });

    it('does not throw and lays the nodes out when two nodes name each other', () => {
      const laidOut = layoutGraph([aside('x', 'y'), aside('y', 'x')], [], { getNodeSize });

      expect(laidOut.map(({ id }) => id)).toEqual(['x', 'y']);
    });

    it('leaves the positions of every other node identical to a layout without the asides', () => {
      const edges = [...chainEdges, edge('a', 'c')];
      const without = layoutGraph(chain, edges, { getNodeSize });
      const withAsides = layoutGraph(
        [...chain, aside('note', 'b'), aside('note2', 'b'), aside('note3', 'a')],
        [...edges, edge('b', 'note'), edge('b', 'note2'), edge('a', 'note3'), edge('note', 'c')],
        { getNodeSize }
      );

      const { note, note2, note3, ...rest } = positionsOf(withAsides);
      expect(rest).toEqual(positionsOf(without));
      expect([note, note2, note3].every(Boolean)).toBe(true);
    });

    it('ignores the edges touching asides, so they add no rank', () => {
      const nodes = [...chain, aside('note', 'a')];
      const laidOut = layoutGraph(nodes, [...chainEdges, edge('a', 'note'), edge('note', 'c')], {
        getNodeSize,
      });
      const without = layoutGraph(chain, chainEdges, { getNodeSize });

      // c is one rank after b, however the aside is wired.
      expect(positionsOf(laidOut).c).toEqual(positionsOf(without).c);
    });

    it('keeps the input order of the nodes and returns each exactly once', () => {
      const nodes = [aside('note', 'b'), ...chain];
      const laidOut = layoutGraph(nodes, chainEdges, { getNodeSize });

      expect(laidOut.map(({ id }) => id)).toEqual(['note', 'a', 'b', 'c']);
    });

    it('places an aside on whole or half pixels', () => {
      const odd = ({ id }: CanvasNode) =>
        id === 'note' ? { width: 121, height: 47 } : { width: 101, height: 43 };
      const laidOut = layoutGraph([node('b'), aside('note', 'b')], [], { getNodeSize: odd });
      const { x, y } = positionsOf(laidOut).note;

      expect(Number.isInteger(x * 2)).toBe(true);
      expect(Number.isInteger(y * 2)).toBe(true);
    });
  });

  it('returns an empty array for an empty graph', () => {
    expect(layoutGraph([], [], { getNodeSize: () => ({ width: 1, height: 1 }) })).toEqual([]);
  });
});
