/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { KnowledgeGraph } from '../knowledge_graph';
import { MIN_ZOOM } from '../map_zoom';
import { drawFrame, type DrawScene } from './explore_draw';
import { deriveBubbles, frameBox, layoutBubbles, UNOWNED_BUBBLE } from './explore_model';
import { ExploreView } from './explore_view';
import { fakeContext, realisticGraph } from './explore_test_utils';

/**
 * What the canvas draws for data shaped like real scans, checked on a recording context: a canvas
 * that draws nothing for nodes it has is the failure these guard against.
 */

const WIDTH = 900;
const HEIGHT = 520;

const sceneFor = (graph: KnowledgeGraph, width = WIDTH, height = HEIGHT): DrawScene => {
  const layout = layoutBubbles(deriveBubbles(graph));
  return {
    width,
    height,
    dpr: 2,
    t: frameBox(layout.bounds, width, height, { maxK: 1.2, minK: MIN_ZOOM / 3 }),
    layout,
    byId: graph.byId,
    edges: graph.edges,
    colorOf: (node) => (node.kind === 'team' ? '#16c5c0' : '#61a2ff'),
    bubbleColorOf: () => '#16c5c0',
    sourceBadge: (source) => ({ letter: source[0].toUpperCase(), color: '#333333' }),
    theme: {
      text: '#111111',
      chipBg: '#ffffff',
      pillBg: '#1d1e24',
      pillText: '#ffffff',
      edge: '#999999',
      primary: '#0b64dd',
      dark: false,
    },
  };
};

const GITHUB_ONLY = { teams: 0, services: 300, unowned: 300, sources: ['github'] };
const PAGERDUTY_ROOTLY = {
  teams: 222,
  services: 819,
  unowned: 115,
  sources: ['pagerduty', 'rootly'],
};

describe('what the canvas draws for real scans', () => {
  it('300 services, no teams, one source: one "No owner yet" bubble full of dots', () => {
    const graph = realisticGraph(GITHUB_ONLY);
    const scene = sceneFor(graph);
    expect(scene.layout.bubbles.map(({ id }) => id)).toEqual([UNOWNED_BUBBLE]);
    const { ctx, arcs } = fakeContext();
    const result = drawFrame(ctx, scene, 0);
    expect(result.drawn).toBe(300);
    expect(arcs.length).toBeGreaterThanOrEqual(300);
    expect(result.captions.get(UNOWNED_BUBBLE)?.visible).toBe(true);
  });

  it('222 teams and 819 services from two sources: bubbles, captions and every node drawn', () => {
    const graph = realisticGraph(PAGERDUTY_ROOTLY);
    const scene = sceneFor(graph);
    // The top 40 teams, "+N more", and "No owner yet".
    expect(scene.layout.bubbles).toHaveLength(42);
    const { ctx, arcs, fills } = fakeContext();
    const result = drawFrame(ctx, scene, 0);
    expect(result.drawn).toBe(graph.nodes.length);
    expect(arcs.length).toBeGreaterThanOrEqual(graph.nodes.length);
    expect(fills.length).toBeGreaterThan(0);
    expect(
      [...result.captions.values()].filter((caption) => caption.visible).length
    ).toBeGreaterThan(5);
  });

  it('puts every node at a finite place inside the canvas when it fits the view', () => {
    for (const shape of [GITHUB_ONLY, PAGERDUTY_ROOTLY]) {
      const scene = sceneFor(realisticGraph(shape));
      const { t } = scene;
      expect([t.x, t.y, t.k].every(Number.isFinite)).toBe(true);
      expect(t.k).toBeGreaterThan(0);
      for (const place of scene.layout.positions.values()) {
        const x = place.x * t.k + t.x;
        const y = place.y * t.k + t.y;
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(WIDTH);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(HEIGHT);
      }
    }
  });

  it('frames a sane view when the canvas has no size yet', () => {
    const layout = layoutBubbles(deriveBubbles(realisticGraph(GITHUB_ONLY)));
    for (const [w, h] of [
      [0, 0],
      [NaN, 520],
      [900, Infinity],
    ]) {
      const t = frameBox(layout.bounds, w, h);
      expect([t.x, t.y, t.k].every(Number.isFinite)).toBe(true);
      expect(t.k).toBeGreaterThan(0);
    }
  });

  it('draws every type at full strength when nothing is selected', () => {
    const graph = realisticGraph(PAGERDUTY_ROOTLY);
    const { ctx, fills } = fakeContext();
    drawFrame(ctx, sceneFor(graph), 0);
    const dotFills = fills.filter(({ style }) => style === '#16c5c0' || style === '#61a2ff');
    expect(dotFills.length).toBeGreaterThanOrEqual(2);
    expect(dotFills.every(({ alpha }) => alpha > 0.9)).toBe(true);
  });
});

describe('the canvas component', () => {
  let recorded: ReturnType<typeof fakeContext>;
  let getContext: jest.SpyInstance;
  let rect: jest.SpyInstance;
  let frames: FrameRequestCallback[];
  beforeEach(() => {
    recorded = fakeContext();
    getContext = jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => recorded.ctx as unknown as RenderingContext);
    // Nothing is laid out yet: every element measures 0 by 0.
    rect = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ width: 0, height: 0, top: 0, left: 0 }) as DOMRect);
    frames = [];
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());
  const flushFrames = () =>
    act(() => {
      for (let i = 0; i < 5 && frames.length > 0; i++) {
        const pending = frames.splice(0);
        pending.forEach((callback) => callback(performance.now()));
      }
    });

  it('draws the first frame even when the container measures 0, and again once it has a size', () => {
    const graph = realisticGraph(GITHUB_ONLY);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <EuiProvider>
        <I18nProvider>
          <ExploreView
            mode="onboarding"
            graph={graph}
            height={HEIGHT}
            sourceInfo={(source) => ({ label: source, badge: { letter: 'G', color: '#333' } })}
          />
        </I18nProvider>
      </EuiProvider>
    );
    flushFrames();
    // The owner-less bubble draws a sample of 30, so fewer circles than the whole graph.
    expect(recorded.calls.arc ?? 0).toBeGreaterThanOrEqual(100);
    // Laid out now: it is measured again and still draws.
    rect.mockImplementation(() => ({ width: 1200, height: HEIGHT, top: 0, left: 0 }) as DOMRect);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const before = recorded.calls.arc;
    flushFrames();
    expect(recorded.calls.arc).toBeGreaterThanOrEqual(before);
    expect(warn).not.toHaveBeenCalled();
    expect(getContext).toHaveBeenCalled();
  });
});
