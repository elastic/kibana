/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';
import {
  MID_CHIPS_PER_BUBBLE,
  createGlowCache,
  drawFrame,
  withAlpha,
  type DrawScene,
} from './explore_draw';
import { fakeContext } from './explore_test_utils';
import { ArrivalClock, deriveBubbles, frameBox, layoutBubbles, zoomFor } from './explore_model';

const graphOf = (teams: number, perTeam: number): KnowledgeGraph => {
  const nodes: KnowledgeNode[] = [];
  for (let t = 0; t < teams; t++) {
    const team = `team:t${t}`;
    nodes.push({
      id: team,
      kind: 'team',
      label: `Team ${t}`,
      certainty: 'unconfirmed',
      cluster: team,
      investigations: 0,
    });
    for (let s = 0; s < perTeam; s++) {
      nodes.push({
        id: `service:t${t}-${s}`,
        kind: 'service',
        label: `svc-${t}-${s}`,
        certainty: 'unconfirmed',
        cluster: team,
        investigations: 0,
        sources: ['github', 'pagerduty'],
      });
    }
  }
  return { nodes, edges: [], byId: new Map(nodes.map((n) => [n.id, n])), neighbours: new Map() };
};

const sceneOf = (graph: KnowledgeGraph, k?: number, extra: Partial<DrawScene> = {}): DrawScene => {
  const layout = layoutBubbles(deriveBubbles(graph));
  const t = k === undefined ? frameBox(layout.bounds, 900, 500) : { x: 450, y: 250, k };
  return {
    width: 900,
    height: 500,
    dpr: 1,
    t,
    layout,
    byId: graph.byId,
    edges: graph.edges,
    colorOf: (node) => (node.kind === 'team' ? '#ff0000' : '#00ff00'),
    bubbleColorOf: () => '#0000ff',
    sourceBadge: (source) => ({ letter: source[0].toUpperCase(), color: '#333333' }),
    theme: {
      text: '#000000',
      chipBg: '#ffffff',
      pillBg: '#111111',
      pillText: '#ffffff',
      edge: '#999999',
      primary: '#0077cc',
      dark: false,
    },
    ...extra,
  };
};

describe('drawFrame', () => {
  it('fills 1500 dots in a handful of paths, not one per node', () => {
    const graph = graphOf(40, 37);
    expect(graph.nodes.length).toBeGreaterThanOrEqual(1500);
    const { ctx, calls } = fakeContext();
    const result = drawFrame(ctx, sceneOf(graph), 0);
    expect(result.level).toBe('overview');
    expect(result.chips).toEqual([]);
    // One fill per bubble glow, plus one per dot colour.
    expect(calls.fill).toBeLessThanOrEqual(41 + 4);
    expect(calls.arc).toBeGreaterThanOrEqual(1500);
  });

  it('shows team captions at overview and named chips once zoomed in', () => {
    const graph = graphOf(5, 6);
    const overview = drawFrame(fakeContext().ctx, sceneOf(graph), 0);
    expect([...overview.captions.values()].some((caption) => caption.visible)).toBe(true);
    const { ctx, texts } = fakeContext();
    const close = drawFrame(ctx, sceneOf(graph, zoomFor('close') * 1.2), 0);
    expect(close.level).toBe('close');
    expect(close.chips.length).toBeGreaterThan(0);
    expect(texts.some((text) => text.startsWith('svc-') || text.startsWith('Team'))).toBe(true);
    // Source badges up close.
    expect(texts).toContain('G');
  });

  it('does not fill a bubble with names when it is pointed at', () => {
    const graph = graphOf(5, 6);
    const scene = sceneOf(graph, 0.6);
    const result = drawFrame(fakeContext().ctx, { ...scene, hoverBubbleId: 'team:t0' }, 0);
    expect(result.level).toBe('overview');
    expect(result.chips).toEqual([]);
  });

  it('names only the one node pointed at', () => {
    const graph = graphOf(5, 6);
    const scene = sceneOf(graph, 0.6);
    const result = drawFrame(
      fakeContext().ctx,
      { ...scene, hoverBubbleId: 'team:t0', hoverId: 'service:t0-2' },
      0
    );
    expect(result.chips.map((chip) => chip.id)).toEqual(['service:t0-2']);
  });

  it('names at most a dozen per bubble at mid zoom', () => {
    const graph = graphOf(2, 60);
    const result = drawFrame(fakeContext().ctx, sceneOf(graph, zoomFor('mid') * 1.4), 0);
    expect(result.level).toBe('mid');
    for (const team of ['t0', 't1']) {
      const inBubble = result.chips.filter(
        (chip) => chip.id === `team:${team}` || chip.id.startsWith(`service:${team}-`)
      );
      expect(inBubble.length).toBeLessThanOrEqual(MID_CHIPS_PER_BUBBLE);
    }
  });

  it('names nothing outside the selected types', () => {
    const graph = graphOf(3, 4);
    const highlight = new Set(graph.nodes.filter((n) => n.kind === 'team').map((n) => n.id));
    const result = drawFrame(
      fakeContext().ctx,
      sceneOf(graph, zoomFor('close') * 1.2, { highlight }),
      0
    );
    expect(result.chips.every((chip) => highlight.has(chip.id))).toBe(true);
  });

  it('animates while new nodes sparkle and says their names', () => {
    const graph = graphOf(2, 3);
    const clock = new ArrivalClock();
    clock.add(['service:t0-0', 'service:t1-1'], 0);
    const { ctx, texts } = fakeContext();
    const result = drawFrame(ctx, sceneOf(graph, undefined, { clock }), 500);
    expect(result.animating).toBe(true);
    expect(texts).toEqual(expect.arrayContaining(['svc-0-0']));
    const settled = drawFrame(fakeContext().ctx, sceneOf(graph, undefined, { clock }), 60_000);
    expect(settled.animating).toBe(false);
  });

  it('does not animate with reduced motion', () => {
    const graph = graphOf(2, 3);
    const clock = new ArrivalClock(true);
    clock.add(['service:t0-0'], 0);
    expect(drawFrame(fakeContext().ctx, sceneOf(graph, undefined, { clock }), 100).animating).toBe(
      false
    );
  });
});

describe('helpers', () => {
  it('adds an alpha to hex colours only', () => {
    expect(withAlpha('#336699', 0.5)).toBe('#33669980');
    expect(withAlpha('#369', 1)).toBe('#336699ff');
    expect(withAlpha('rgb(0,0,0)', 0.5)).toBe('rgb(0,0,0)');
  });

  it('makes one glow sprite per colour', () => {
    const make = jest.fn(
      () =>
        ({
          width: 0,
          height: 0,
          getContext: () => ({
            createRadialGradient: () => ({ addColorStop: () => {} }),
            fillRect: () => {},
          }),
        }) as unknown as HTMLCanvasElement
    );
    const glow = createGlowCache(make);
    expect(glow('#ff0000')).toBe(glow('#ff0000'));
    glow('#00ff00');
    expect(make).toHaveBeenCalledTimes(2);
  });
});
