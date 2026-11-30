/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GRID_SIZE, RANK_SEPARATION } from './constants';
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

  it('returns an empty array for an empty graph', () => {
    expect(layoutGraph([], [], { getNodeSize: () => ({ width: 1, height: 1 }) })).toEqual([]);
  });
});
