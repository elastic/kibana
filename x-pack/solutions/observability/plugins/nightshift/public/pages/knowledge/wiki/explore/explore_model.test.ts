/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeGraph, KnowledgeNode } from '../knowledge_graph';
import {
  ArrivalClock,
  CAMERA_IDLE_MS,
  FLOURISH_MS,
  cameraShouldFollow,
  driftOf,
  driftPhaseOf,
  MAX_SPARKLES,
  sizeStepOf,
  easeView,
  flourishIntensity,
  shouldFlourish,
  viewsEqual,
  CHIP_HEIGHT,
  KNOWLEDGE_BUBBLE,
  MAX_BATCH_SPREAD_MS,
  MORE_BUBBLE,
  UNOWNED_BUBBLE,
  biggestBubbleFor,
  bubbleRadius,
  buildHitGrid,
  bubblesKey,
  shouldRefit,
  frameBox,
  deriveBubbles,
  frameBubble,
  hitTest,
  layoutBubbles,
  packChips,
  rectsOverlap,
  sparkleAt,
  staggerDelays,
  zoomFor,
  teamOfEntry,
  zoomLevelOf,
} from './explore_model';

const node = (
  partial: Partial<KnowledgeNode> & Pick<KnowledgeNode, 'id' | 'kind'>
): KnowledgeNode => ({
  label: partial.id.split(':')[1] ?? partial.id,
  certainty: 'unconfirmed',
  cluster: 'unowned',
  investigations: 0,
  ...partial,
});

const graphOf = (nodes: KnowledgeNode[]): KnowledgeGraph => ({
  nodes,
  edges: [],
  byId: new Map(nodes.map((n) => [n.id, n])),
  neighbours: new Map(),
});

/** `teams` teams with `perTeam` services each, plus unowned services and incidents. */
export const sampleGraph = (teams: number, perTeam: number, unowned = 0, incidents = 0) => {
  const nodes: KnowledgeNode[] = [];
  for (let t = 0; t < teams; t++) {
    const team = `team:t${t}`;
    nodes.push(
      node({ id: team, kind: 'team', label: `Team ${t}`, cluster: team, sources: ['pagerduty'] })
    );
    for (let s = 0; s < perTeam + (t % 3); s++) {
      nodes.push(
        node({
          id: `service:t${t}-s${s}`,
          kind: 'service',
          label: `svc-${t}-${s}`,
          cluster: team,
          sources: ['github'],
        })
      );
    }
  }
  for (let u = 0; u < unowned; u++) {
    nodes.push(node({ id: `service:u${u}`, kind: 'service', cluster: 'unowned' }));
  }
  for (let i = 0; i < incidents; i++) {
    nodes.push(node({ id: `incident:i${i}`, kind: 'alert', cluster: 'knowledge' }));
  }
  return graphOf(nodes);
};

describe('deriveBubbles', () => {
  it('draws only a sample of the owner-less services but counts them all', () => {
    const graph = graphOf(
      Array.from({ length: 5 }, (_, i) =>
        node({ id: `service:s${i}`, kind: 'service', cluster: 'unowned' })
      )
    );
    const [unowned] = deriveBubbles(graph, { unownedSample: 2 });
    expect(unowned).toMatchObject({ kind: 'unowned', count: 5, hidden: 3 });
  });

  it('makes one bubble per team with its name, service count and sources', () => {
    const graph = graphOf([
      node({
        id: 'team:billing',
        kind: 'team',
        label: 'Platform Billing',
        cluster: 'team:billing',
        sources: ['pagerduty'],
      }),
      node({
        id: 'service:checkout',
        kind: 'service',
        cluster: 'team:billing',
        sources: ['github', 'rootly'],
      }),
      node({
        id: 'service:invoices',
        kind: 'service',
        cluster: 'team:billing',
        sources: ['github'],
      }),
      node({ id: 'service:orphan', kind: 'service', cluster: 'unowned' }),
      node({ id: 'incident:outage', kind: 'alert', cluster: 'knowledge' }),
    ]);
    const [team, unowned, knowledge] = deriveBubbles(graph);
    expect(team).toMatchObject({
      id: 'team:billing',
      kind: 'team',
      label: 'Platform Billing',
      hubId: 'team:billing',
      count: 2,
      countOf: 'services',
      sources: ['github', 'pagerduty', 'rootly'],
    });
    expect(unowned).toMatchObject({ id: UNOWNED_BUBBLE, kind: 'unowned', count: 1 });
    expect(knowledge).toMatchObject({
      id: KNOWLEDGE_BUBBLE,
      kind: 'knowledge',
      count: 1,
      countOf: 'entries',
    });
  });

  it('keeps the top 40 teams and puts the rest in one "+N more" bubble', () => {
    const bubbles = deriveBubbles(sampleGraph(55, 3));
    const teams = bubbles.filter((bubble) => bubble.kind === 'team');
    expect(teams).toHaveLength(40);
    const more = bubbles.find((bubble) => bubble.id === MORE_BUBBLE);
    expect(more).toMatchObject({ kind: 'more', count: 15, countOf: 'teams' });
    // Biggest first: no kept team is smaller than one put in "more".
    expect(Math.min(...teams.map((bubble) => bubble.count))).toBeGreaterThanOrEqual(3);
  });

  it('orders members services first, then the most recent', () => {
    const graph = graphOf([
      node({ id: 'team:a', kind: 'team', cluster: 'team:a' }),
      node({ id: 'service:old', kind: 'service', cluster: 'team:a' }),
      node({ id: 'service:new', kind: 'service', cluster: 'team:a' }),
    ]);
    const recency = new Map([
      ['service:old', 1],
      ['service:new', 2],
    ]);
    expect(deriveBubbles(graph, { recency })[0].memberIds).toEqual(['service:new', 'service:old']);
  });

  it('groups by another field when asked', () => {
    const graph = sampleGraph(2, 1);
    const bubbles = deriveBubbles(graph, {
      grouping: { assign: (n) => n.kind, labelOf: (value) => value.toUpperCase() },
    });
    expect(bubbles.map((bubble) => bubble.label).sort()).toEqual(['SERVICE', 'TEAM']);
  });
});

describe('entries under Group by Team', () => {
  it('sit with the team owning a service they are about, else a team they mention, else apart', () => {
    const nodes = [
      node({ id: 'team:billing', kind: 'team', cluster: 'team:billing' }),
      node({ id: 'team:sre', kind: 'team', cluster: 'team:sre' }),
      node({ id: 'service:checkout', kind: 'service', cluster: 'team:billing' }),
      node({ id: 'page:runbook', kind: 'runbook', cluster: 'knowledge' }),
      node({ id: 'page:memo', kind: 'memory', cluster: 'knowledge' }),
      node({ id: 'page:lonely', kind: 'query', cluster: 'knowledge' }),
    ];
    const graph = {
      ...graphOf(nodes),
      neighbours: new Map([
        ['page:runbook', new Set(['service:checkout'])],
        ['page:memo', new Set(['team:sre'])],
      ]),
    };
    expect(teamOfEntry(graph, nodes[3])).toBe('team:billing');
    expect(teamOfEntry(graph, nodes[4])).toBe('team:sre');
    expect(teamOfEntry(graph, nodes[5])).toBeUndefined();
    const bubbles = deriveBubbles(graph);
    expect(bubbles.find((b) => b.id === 'team:billing')?.memberIds).toContain('page:runbook');
    expect(bubbles.find((b) => b.id === 'team:sre')?.memberIds).toContain('page:memo');
    expect(bubbles.find((b) => b.id === KNOWLEDGE_BUBBLE)?.memberIds).toEqual(['page:lonely']);
  });
});

describe('showing only some kinds', () => {
  it('keeps services in their team bubble when teams are filtered out, and drops what is not shown', () => {
    const graph = sampleGraph(2, 3, 2, 2);
    const bubbles = deriveBubbles(graph, { show: (n) => n.kind === 'service' });
    const team = bubbles.find((bubble) => bubble.id === 'team:t0')!;
    expect(team.hubId).toBeUndefined();
    expect(team.memberIds.every((id) => id.startsWith('service:'))).toBe(true);
    expect(bubbles.find((bubble) => bubble.id === KNOWLEDGE_BUBBLE)).toBeUndefined();
    expect(bubbles.find((bubble) => bubble.id === UNOWNED_BUBBLE)).toBeDefined();
  });

  it('drops a team bubble with nothing shown in it', () => {
    const graph = sampleGraph(1, 2, 0, 1);
    const bubbles = deriveBubbles(graph, { show: (n) => n.kind === 'alert' });
    expect(bubbles.map(({ id }) => id)).toEqual([KNOWLEDGE_BUBBLE]);
  });
});

describe('zoom levels', () => {
  it('goes overview, mid, close as the zoom grows', () => {
    expect(zoomLevelOf(0.3)).toBe('overview');
    expect(zoomLevelOf(zoomFor('mid'))).toBe('mid');
    expect(zoomLevelOf(zoomFor('close') - 0.01)).toBe('mid');
    expect(zoomLevelOf(zoomFor('close'))).toBe('close');
  });

  it('frames a bubble at least at mid zoom so its names show', () => {
    const layout = layoutBubbles(deriveBubbles(sampleGraph(3, 30)));
    expect(zoomLevelOf(frameBubble(layout.bubbles[0], 900, 500).k)).not.toBe('overview');
  });
});

describe('layoutBubbles', () => {
  it('is deterministic and never overlaps two bubbles', () => {
    const graph = sampleGraph(40, 15, 20, 10);
    const first = layoutBubbles(deriveBubbles(graph));
    const second = layoutBubbles(deriveBubbles(graph));
    expect(second.bubbles.map(({ x, y, r }) => [x, y, r])).toEqual(
      first.bubbles.map(({ x, y, r }) => [x, y, r])
    );
    for (const a of first.bubbles) {
      for (const b of first.bubbles) {
        if (a !== b) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
        }
      }
    }
  });

  it('is stable: one new node leaves every existing node where it was', () => {
    const base = sampleGraph(8, 12, 5, 3);
    const first = layoutBubbles(deriveBubbles(base));
    const extra = node({
      id: 'service:t3-new',
      kind: 'service',
      label: 'aaa-new',
      cluster: 'team:t3',
    });
    const next = graphOf([...base.nodes, extra]);
    const second = layoutBubbles(deriveBubbles(next), first);
    let farthest = 0;
    for (const [id, was] of first.positions) {
      const now = second.positions.get(id)!;
      farthest = Math.max(farthest, Math.hypot(now.x - was.x, now.y - was.y));
    }
    // The bubble that grew may nudge a neighbour a little; nothing is reshuffled.
    expect(farthest).toBeLessThan(25);
    expect(second.positions.has('service:t3-new')).toBe(true);
    // Without the previous layout the alphabetical newcomer would shift its whole bubble.
    for (const a of second.bubbles) {
      for (const b of second.bubbles) {
        if (a !== b) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
        }
      }
    }
  });

  it('gives the same layout for the same bubbles, and a key that says so', () => {
    const bubbles = deriveBubbles(sampleGraph(4, 6));
    const first = layoutBubbles(bubbles);
    const again = layoutBubbles(bubbles, first);
    expect(again.bubbles.map(({ x, y }) => [x, y])).toEqual(
      first.bubbles.map(({ x, y }) => [x, y])
    );
    expect([...again.positions]).toEqual([...first.positions]);
    expect(bubblesKey(deriveBubbles(sampleGraph(4, 6)))).toBe(bubblesKey(bubbles));
    expect(bubblesKey(deriveBubbles(sampleGraph(4, 7)))).not.toBe(bubblesKey(bubbles));
  });

  it('leaves the camera alone for small growth, moves it when content leaves the view', () => {
    const box = { minX: -100, minY: -100, maxX: 100, maxY: 100 };
    const fitted = frameBox(box, 800, 400, { maxK: 1.2 });
    expect(
      shouldRefit(fitted, frameBox({ ...box, maxX: 110 }, 800, 400, { maxK: 1.2 }), box, 800, 400)
    ).toBe(false);
    const bigger = { ...box, maxX: 600 };
    expect(shouldRefit(fitted, frameBox(bigger, 800, 400, { maxK: 1.2 }), bigger, 800, 400)).toBe(
      true
    );
  });

  it('sizes bubbles by what they hold and keeps members inside', () => {
    expect(bubbleRadius(40)).toBeGreaterThan(bubbleRadius(4));
    const layout = layoutBubbles(deriveBubbles(sampleGraph(5, 20)));
    for (const bubble of layout.bubbles) {
      for (const id of bubble.memberIds) {
        const place = layout.positions.get(id)!;
        expect(Math.hypot(place.x - bubble.x, place.y - bubble.y)).toBeLessThan(bubble.r);
      }
    }
  });

  it('finds the bubble holding most of a kind', () => {
    const graph = sampleGraph(3, 2, 6);
    const layout = layoutBubbles(deriveBubbles(graph));
    const unowned = new Set(
      graph.nodes.filter((n) => n.id.startsWith('service:u')).map((n) => n.id)
    );
    expect(biggestBubbleFor(layout, unowned)?.id).toBe(UNOWNED_BUBBLE);
  });
});

describe('hit testing', () => {
  it('finds the node under the pointer from a grid of cells', () => {
    const layout = layoutBubbles(deriveBubbles(sampleGraph(10, 10)));
    const grid = buildHitGrid(layout.positions);
    for (const [id, place] of [...layout.positions].slice(0, 30)) {
      expect(hitTest(grid, layout.positions, place.x + 1, place.y - 1)).toBe(id);
    }
    expect(hitTest(grid, layout.positions, 1e6, 1e6)).toBeUndefined();
  });
});

describe('packChips', () => {
  it('never overlaps two chips and keeps them on the canvas, the most important first', () => {
    const candidates = Array.from({ length: 200 }, (_, i) => ({
      id: `n${i}`,
      x: (i * 37) % 600,
      y: (i * 53) % 400,
      text: `service-${i}-checkout-api`,
      priority: i === 199 ? 1000 : -i,
    }));
    const placed = packChips(candidates, { bounds: { width: 600, height: 400 } });
    expect(placed.length).toBeGreaterThan(5);
    expect(placed[0].id).toBe('n199');
    for (const a of placed) {
      expect(a.height).toBeGreaterThanOrEqual(CHIP_HEIGHT);
      expect(a.left).toBeGreaterThanOrEqual(0);
      for (const b of placed) {
        if (a !== b) {
          expect(rectsOverlap(a, b, 0)).toBe(false);
        }
      }
    }
  });

  it('places discovery names beside their nodes, clear of what is already there', () => {
    const occupied = [{ left: 100, top: 90, width: 120, height: 22 }];
    const names = packChips(
      Array.from({ length: 10 }, (_, i) => ({
        id: `n${i}`,
        x: 100,
        y: 100 + i * 8,
        text: 'checkout-api',
        priority: -i,
      })),
      { anchor: 'right', occupied, nodeRadiusPx: 4, limit: 12 }
    );
    expect(names.length).toBeGreaterThan(0);
    for (const a of names) {
      expect(a.left).toBeGreaterThan(100);
      expect(occupied.some((rect) => rectsOverlap(a, rect))).toBe(false);
      for (const b of names) {
        if (a !== b) {
          expect(rectsOverlap(a, b, 0)).toBe(false);
        }
      }
    }
  });

  it('cuts long names with an ellipsis', () => {
    const [chip] = packChips([{ id: 'a', x: 300, y: 100, text: 'x'.repeat(80), priority: 1 }]);
    expect(chip.text.endsWith('…')).toBe(true);
  });
});

describe('arrivals', () => {
  it('staggers a batch 45 ms apart, the whole batch within 1.5 s', () => {
    expect(staggerDelays(3)).toEqual([0, 45, 90]);
    const big = staggerDelays(1500);
    expect(big[big.length - 1]).toBeLessThanOrEqual(MAX_BATCH_SPREAD_MS);
    expect(big[1] - big[0]).toBeLessThanOrEqual(45);
  });

  it('sparkles: grows from nothing with an overshoot, rings, glints, shimmers, then settles', () => {
    expect(sparkleAt(-10).scale).toBe(0);
    expect(sparkleAt(0).scale).toBeCloseTo(0);
    expect(Math.max(...[150, 200, 250, 300].map((t) => sparkleAt(t).scale))).toBeGreaterThan(1);
    expect(sparkleAt(450).scale).toBe(1);
    expect(sparkleAt(100).ringAlpha).toBeGreaterThan(sparkleAt(600).ringAlpha);
    expect(sparkleAt(700).ringAlpha).toBe(0);
    expect(sparkleAt(250).glint).toBeGreaterThan(0.9);
    expect(sparkleAt(1200).shimmer).toBeGreaterThan(0);
    expect(sparkleAt(5000).shimmer).toBe(0);
    expect(sparkleAt(1000).name).toBe(1);
    expect(sparkleAt(2600).name).toBe(0);
    // A team rings bigger than a service.
    expect(sparkleAt(600, true).ring).toBeGreaterThan(sparkleAt(600).ring);
  });

  it('schedules a node once: seeing it again never restarts its sparkle', () => {
    const clock = new ArrivalClock();
    expect(clock.add(['a', 'b'], 1000)).toBe(2);
    expect(clock.add(['a', 'c'], 5000)).toBe(1);
    expect(clock.sparkle('a', 5000)).toBeUndefined();
    expect(clock.sparkle('c', 5100)?.scale).toBeGreaterThan(0);
    expect(clock.arrivals().map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });

  it('sparkles only a handful of a big batch; the rest fade in once and never replay', () => {
    const clock = new ArrivalClock();
    const ids = Array.from({ length: 300 }, (_, i) => `n${i}`);
    expect(clock.add(ids, 1000)).toBe(300);
    expect(clock.arrivals()).toHaveLength(MAX_SPARKLES);
    expect(clock.fade('n100', 1000)).toBe(0);
    expect(clock.fade('n100', 1450)).toBeGreaterThan(0.3);
    expect(clock.isFading(1500)).toBe(true);
    expect(clock.fade('n100', 5000)).toBe(1);
    // Seen again later: nothing new, no new fade or sparkle.
    expect(clock.add(ids, 9000)).toBe(0);
    expect(clock.fade('n100', 9000)).toBe(1);
    expect(clock.sparkle('n100', 9100)).toBeUndefined();
    expect(clock.isFading(9100)).toBe(false);
  });

  it('keeps a bubble the same size until it fills to the next step', () => {
    expect(sizeStepOf(5)).toBe(sizeStepOf(6));
    expect(sizeStepOf(50)).toBeGreaterThanOrEqual(50);
    const steps = new Set(Array.from({ length: 100 }, (_, i) => sizeStepOf(i + 1)));
    expect(steps.size).toBeLessThan(12);
  });

  it('gives a bubble the same drift phase whatever its place in the list', () => {
    expect(driftPhaseOf('team:a')).toBe(driftPhaseOf('team:a'));
    expect(driftPhaseOf('team:a')).not.toBe(driftPhaseOf('team:b'));
  });

  it('takes a feed of 1500 nodes in one call, with no per-node work later', () => {
    const clock = new ArrivalClock();
    const ids = Array.from({ length: 1500 }, (_, i) => `n${i}`);
    expect(clock.add(ids, 0)).toBe(1500);
    expect(clock.isActive(100)).toBe(true);
    expect(clock.activeIds(MAX_BATCH_SPREAD_MS + 10).length).toBeLessThanOrEqual(1500);
    expect(clock.isActive(60_000)).toBe(false);
    expect(clock.activeIds(60_000)).toEqual([]);
  });

  it('never sparkles with reduced motion, but still lists what arrived', () => {
    const clock = new ArrivalClock(true);
    clock.add(['a'], 1000);
    expect(clock.sparkle('a', 1000)).toBeUndefined();
    expect(clock.isActive(1000)).toBe(false);
    expect(clock.arrivals()).toEqual([{ id: 'a', start: 1000 }]);
  });
});

describe('the onboarding showcase', () => {
  it('fits the content, eases there without jumps, and settles', () => {
    const layout = layoutBubbles(deriveBubbles(sampleGraph(5, 10)));
    const target = frameBubble(layout.bubbles[0], 900, 500);
    let view = { x: 0, y: 0, k: 0.2 };
    let steps = 0;
    while (!viewsEqual(view, target) && steps < 500) {
      const next = easeView(view, target, 0.08);
      // Never overshoots: every step moves toward the target.
      expect(Math.abs(target.k - next.k)).toBeLessThanOrEqual(Math.abs(target.k - view.k));
      view = next;
      steps += 1;
    }
    expect(viewsEqual(view, target)).toBe(true);
    expect(steps).toBeGreaterThan(5);
  });

  it('pauses the auto camera while someone moves the view, and resumes after a while', () => {
    expect(cameraShouldFollow(undefined, 1000)).toBe(true);
    expect(cameraShouldFollow(1000, 2000)).toBe(false);
    expect(cameraShouldFollow(1000, 1000 + CAMERA_IDLE_MS)).toBe(true);
  });

  it('drifts each bubble a little, on its own phase', () => {
    const a = driftOf(0, 1000);
    const b = driftOf(1, 1000);
    expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(5);
    expect(a).not.toEqual(b);
    expect(driftOf(0, 1000)).toEqual(a);
  });

  it('plays the finish flourish once, when the scans become done, never with reduced motion', () => {
    expect(shouldFlourish(true, true, false, false)).toBe(true);
    expect(shouldFlourish(true, true, true, false)).toBe(false);
    expect(shouldFlourish(false, true, false, false)).toBe(false);
    expect(shouldFlourish(true, true, false, true)).toBe(false);
    // A wave from the centre outward, over within its time.
    expect(flourishIntensity(0.1, 0)).toBeGreaterThan(flourishIntensity(0.1, 0.9));
    expect(flourishIntensity(0.8, 0.9)).toBeGreaterThan(flourishIntensity(0.8, 0));
    expect(flourishIntensity(1, 0.5)).toBe(0);
    expect(FLOURISH_MS).toBeGreaterThan(1000);
  });
});
