/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Viewport } from '@xyflow/react';
import { MAX_ZOOM } from '../../constants';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../../types';
import { computeReveal } from './compute_reveal';

const WIDTH = 1000;
const HEIGHT = 1000;

const group: DiscoveryNode = {
  id: 'group:fact',
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  cx: 500,
  cy: 500,
  r: 200,
};

const type: DiscoveryNode = {
  id: 'type:fact.query',
  level: 'type',
  groupId: 'fact',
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
  groupId: 'fact',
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
const viewportCentredOn = (
  x: number,
  y: number,
  zoom: number,
  width = WIDTH,
  height = HEIGHT
): Viewport => ({
  x: width / 2 - x * zoom,
  y: height / 2 - y * zoom,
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

  it.each([
    { width: 1600, height: 400 },
    { width: 400, height: 1600 },
  ])('measures fill against the shorter side of a $width x $height pane', ({ width, height }) => {
    // Group diameter 400 at zoom 1.5 fills 150% of the 400px side but only 37.5% of the 1600px side.
    // Group only, so the nested type doesn't take over the reveal.
    const groupOnlyLayout: DiscoveryLayout = { nodes: [group], byId: new Map([[group.id, group]]) };
    const viewport = viewportCentredOn(group.cx, group.cy, 1.5, width, height);

    expect(
      computeReveal({ layout: groupOnlyLayout, focus: undefined, viewport, width, height })
    ).toBe(group.id);
  });

  it('maps the pane center to world coordinates from the viewport translation and zoom', () => {
    // World center: (800 / 2 - -300) / 2 = 350 and (600 / 2 - -100) / 2 = 200.
    const target: DiscoveryNode = {
      id: 'group:target',
      level: 'group',
      groupId: 'fact',
      key: 'target',
      label: 'Target',
      cx: 350,
      cy: 200,
      r: 100,
    };
    const targetLayout: DiscoveryLayout = {
      nodes: [target],
      byId: new Map([[target.id, target]]),
    };
    const viewport: Viewport = { x: -300, y: -100, zoom: 2 };

    expect(
      computeReveal({ layout: targetLayout, focus: undefined, viewport, width: 800, height: 600 })
    ).toBe(target.id);
  });

  describe('circles too small to fill the viewport at MAX_ZOOM', () => {
    // At MAX_ZOOM it fills 40% of the pane. The thresholds scale to enter 38%, exit ~23%.
    const MAX_FILL = 0.4;
    const tiny: DiscoveryNode = {
      id: 'group:tiny',
      level: 'group',
      groupId: 'fact',
      key: 'tiny',
      label: 'Tiny',
      cx: 500,
      cy: 500,
      r: (MAX_FILL * WIDTH) / (2 * MAX_ZOOM),
    };
    const tinyLayout: DiscoveryLayout = { nodes: [tiny], byId: new Map([[tiny.id, tiny]]) };
    const zoomForFill = (fill: number): number => (fill * WIDTH) / (2 * tiny.r);
    const reveal = (focus: string | undefined, fill: number): DiscoveryFocus =>
      computeReveal({
        layout: tinyLayout,
        focus,
        viewport: viewportCentredOn(tiny.cx, tiny.cy, zoomForFill(fill)),
        width: WIDTH,
        height: HEIGHT,
      });

    it('enters the circle once it fills as much as the camera allows', () => {
      expect(reveal(undefined, MAX_FILL)).toBe(tiny.id);
    });

    it('enters slightly below MAX_ZOOM, within the safety margin', () => {
      // 39% is just above the 38% enter threshold. 37% is just below it.
      expect(reveal(undefined, 0.39)).toBe(tiny.id);
      expect(reveal(undefined, 0.37)).toBeUndefined();
    });

    it('keeps a gap between the enter and exit thresholds', () => {
      // 30% is below the scaled enter threshold, above the scaled exit threshold.
      expect(reveal(undefined, 0.3)).toBeUndefined();
      expect(reveal(tiny.id, 0.3)).toBe(tiny.id);
    });

    it('leaves the circle once it shrinks below the scaled exit threshold', () => {
      expect(reveal(tiny.id, 0.2)).toBeUndefined();
    });
  });
});
