/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Viewport } from '@xyflow/react';
import type { DiscoveryLayout, DiscoveryNode } from '../../types';
import { computeReveal } from './compute_reveal';

const WIDTH = 1000;
const HEIGHT = 1000;

const group: DiscoveryNode = {
  id: 'group:fact',
  level: 'group',
  key: 'fact',
  label: 'Facts',
  cx: 500,
  cy: 500,
  r: 200,
};

const type: DiscoveryNode = {
  id: 'type:fact.query',
  level: 'type',
  key: 'fact.query',
  label: 'Query',
  parentId: group.id,
  cx: 500,
  cy: 500,
  r: 100,
};

const siblingType: DiscoveryNode = {
  id: 'type:fact.other',
  level: 'type',
  key: 'fact.other',
  label: 'Other',
  parentId: group.id,
  cx: 700,
  cy: 500,
  r: 100,
};

const nodes = [group, type, siblingType];
const layout: DiscoveryLayout = { nodes, byId: new Map(nodes.map((node) => [node.id, node])) };

/** Places the world point (x, y) at the centre of the viewport, at the given zoom. */
const viewportCentredOn = (x: number, y: number, zoom: number): Viewport => ({
  x: WIDTH / 2 - x * zoom,
  y: HEIGHT / 2 - y * zoom,
  zoom,
});

describe('computeReveal', () => {
  it('drills into a top-level circle once it fills enough of the viewport', () => {
    // Group diameter 400 at zoom 2 fills 80% of the shorter side, past the 65% enter ratio.
    const viewport = viewportCentredOn(group.cx, group.cy, 2);

    expect(
      computeReveal({ layout, focus: undefined, viewport, width: WIDTH, height: HEIGHT })
    ).toBe(group.id);
  });

  it('drills through two nested levels in a single computation', () => {
    // At zoom 4 both the group (160%) and the type (80%) clear the enter ratio.
    const viewport = viewportCentredOn(type.cx, type.cy, 4);

    expect(
      computeReveal({ layout, focus: undefined, viewport, width: WIDTH, height: HEIGHT })
    ).toBe(type.id);
  });

  it('does not drill in when the circle is large enough but off-centre', () => {
    const viewport = viewportCentredOn(2000, 2000, 2);

    expect(
      computeReveal({ layout, focus: undefined, viewport, width: WIDTH, height: HEIGHT })
    ).toBeUndefined();
  });

  it('leaves a focused circle for its parent once it shrinks below the exit ratio', () => {
    // At zoom 1.5 the type fills 30% (below the 40% exit ratio) but the group still fills 60%.
    const viewport = viewportCentredOn(type.cx, type.cy, 1.5);

    expect(computeReveal({ layout, focus: type.id, viewport, width: WIDTH, height: HEIGHT })).toBe(
      group.id
    );
  });

  it('leaves all the way to the whole graph when a top-level group shrinks below the exit ratio', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 0.5);

    expect(
      computeReveal({ layout, focus: group.id, viewport, width: WIDTH, height: HEIGHT })
    ).toBeUndefined();
  });

  it('leaves a focused circle once it is panned away from, even without zooming out', () => {
    const viewport = viewportCentredOn(2000, 2000, 2);

    expect(
      computeReveal({ layout, focus: group.id, viewport, width: WIDTH, height: HEIGHT })
    ).toBeUndefined();
  });

  it('keeps the current focus when no node crosses the enter or exit ratio', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 1.2);

    expect(computeReveal({ layout, focus: group.id, viewport, width: WIDTH, height: HEIGHT })).toBe(
      group.id
    );
  });

  it('keeps the whole-graph focus when nothing qualifies to be entered', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 0.5);

    expect(
      computeReveal({ layout, focus: undefined, viewport, width: WIDTH, height: HEIGHT })
    ).toBeUndefined();
  });

  it('focuses a sibling type in one step when the camera centres on it', () => {
    const viewport = viewportCentredOn(siblingType.cx, siblingType.cy, 4);

    expect(computeReveal({ layout, focus: type.id, viewport, width: WIDTH, height: HEIGHT })).toBe(
      siblingType.id
    );
  });

  it('returns the previous focus unchanged when the pane is not measured', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 2);

    expect(computeReveal({ layout, focus: group.id, viewport, width: 0, height: HEIGHT })).toBe(
      group.id
    );
    expect(computeReveal({ layout, focus: type.id, viewport, width: WIDTH, height: 0 })).toBe(
      type.id
    );
  });

  it('keeps a focused node visible at a fill between exit and enter thresholds', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 1.25);

    expect(computeReveal({ layout, focus: group.id, viewport, width: WIDTH, height: HEIGHT })).toBe(
      group.id
    );
  });

  it('does not enter an unfocused node at the same fill between exit and enter thresholds', () => {
    const viewport = viewportCentredOn(group.cx, group.cy, 1.25);

    expect(
      computeReveal({ layout, focus: undefined, viewport, width: WIDTH, height: HEIGHT })
    ).toBeUndefined();
  });
});
