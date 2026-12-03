/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FACT_TYPE_PREFIX } from '../../../../common/dreaming';
import {
  computeFocus,
  discoveryFocusEqual,
  focusFromNode,
  getParentFocus,
} from './compute_focus';
import { ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from './discovery_constants';
import { packTypeLayout } from './pack_discovery_layout';

const WIDTH = 800;
const HEIGHT = 600;

const viewportOnNode = (
  node: { cx: number; cy: number; r: number },
  fillRatio: number
) => {
  const zoom = (fillRatio * Math.min(WIDTH, HEIGHT)) / (node.r * 2);
  return {
    x: WIDTH / 2 - node.cx * zoom,
    y: HEIGHT / 2 - node.cy * zoom,
    zoom,
  };
};

const layout = packTypeLayout([
  { type: `${FACT_TYPE_PREFIX}query`, count: 20 },
  { type: `${FACT_TYPE_PREFIX}policy`, count: 3 },
]);

const factGroup = layout.groups[0];
const queryType = layout.groups[0].children.find(
  (node) => node.kind === 'type' && node.type === 'fact.query'
);

const rootFocus = { level: 'root' } as const;

describe('computeFocus', () => {
  if (factGroup === undefined || queryType === undefined || queryType.kind !== 'type') {
    throw new Error('layout fixture missing fact group or query type');
  }

  it('drills into a group at the enter ratio', () => {
    const focus = computeFocus({
      layout,
      previous: rootFocus,
      viewport: viewportOnNode(factGroup, ZOOM_ENTER_RATIO + 0.02),
      width: WIDTH,
      height: HEIGHT,
    });
    expect(focus).toEqual({ level: 'group', group: 'fact' });
  });

  it('keeps focus between exit and enter ratios', () => {
    const groupFocus = { level: 'group', group: 'fact' } as const;
    const midRatio = (ZOOM_ENTER_RATIO + ZOOM_EXIT_RATIO) / 2;
    const focus = computeFocus({
      layout,
      previous: groupFocus,
      viewport: viewportOnNode(factGroup, midRatio),
      width: WIDTH,
      height: HEIGHT,
    });
    expect(focus).toEqual(groupFocus);
  });

  it('zooms out to root when below the exit ratio', () => {
    const groupFocus = { level: 'group', group: 'fact' } as const;
    const focus = computeFocus({
      layout,
      previous: groupFocus,
      viewport: viewportOnNode(factGroup, ZOOM_EXIT_RATIO - 0.05),
      width: WIDTH,
      height: HEIGHT,
    });
    expect(focus).toEqual(rootFocus);
  });

  it('zooms out when the view centre leaves the focused node', () => {
    const typeFocus = { level: 'type', group: 'fact', type: 'fact.query' } as const;
    const viewport = viewportOnNode(queryType, ZOOM_EXIT_RATIO + 0.05);
    const offCentre = { ...viewport, x: viewport.x + 400 };
    const focus = computeFocus({
      layout,
      previous: typeFocus,
      viewport: offCentre,
      width: WIDTH,
      height: HEIGHT,
    });
    expect(focus.level).toBe('group');
  });

  it('drills multiple levels in one call', () => {
    const focus = computeFocus({
      layout,
      previous: rootFocus,
      viewport: viewportOnNode(queryType, ZOOM_ENTER_RATIO + 0.02),
      width: WIDTH,
      height: HEIGHT,
    });
    expect(focus).toEqual({
      level: 'type',
      group: 'fact',
      type: 'fact.query',
    });
  });
});

describe('focus helpers', () => {
  it('maps nodes to focus and parent levels', () => {
    const group = layout.groups[0];
    if (group === undefined) {
      throw new Error('missing group');
    }
    expect(focusFromNode(group)).toEqual({ level: 'group', group: 'fact' });
    const typeNode = group.children[0];
    if (typeNode === undefined) {
      throw new Error('missing type');
    }
    expect(focusFromNode(typeNode)?.level).toBe('type');
    expect(getParentFocus({ level: 'type', group: 'fact', type: 'fact.query' })).toEqual({
      level: 'group',
      group: 'fact',
    });
    expect(
      discoveryFocusEqual({ level: 'group', group: 'fact' }, { level: 'group', group: 'fact' })
    ).toBe(true);
  });
});