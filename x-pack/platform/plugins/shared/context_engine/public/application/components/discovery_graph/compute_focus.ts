/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from './discovery_constants';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from './discovery_types';

const MAX_ZOOM_FOCUS_ITERATIONS = 4;

type PositionedNode = Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>;

export const focusFromNode = (node: DiscoveryNode): DiscoveryFocus | undefined => {
  if (node.kind === 'group') {
    return { level: 'group', group: node.group };
  }
  if (node.kind === 'type') {
    return { level: 'type', group: node.group, type: node.type };
  }
  return undefined;
};

export const getFocusNode = (
  layout: DiscoveryLayout,
  focus: DiscoveryFocus
): DiscoveryNode | undefined => {
  if (focus.level === 'root') {
    return undefined;
  }
  const id = focus.level === 'group' ? `group:${focus.group}` : `type:${focus.type}`;
  return layout.byId.get(id);
};

export const getParentFocus = (focus: DiscoveryFocus): DiscoveryFocus => {
  if (focus.level === 'type') {
    return { level: 'group', group: focus.group };
  }
  return { level: 'root' };
};

export const discoveryFocusEqual = (a: DiscoveryFocus, b: DiscoveryFocus): boolean => {
  if (a.level !== b.level) {
    return false;
  }
  if (a.level === 'root') {
    return true;
  }
  if (a.level === 'group' && b.level === 'group') {
    return a.group === b.group;
  }
  if (a.level === 'type' && b.level === 'type') {
    return a.group === b.group && a.type === b.type;
  }
  return false;
};

const getWorldCentre = (
  viewport: { x: number; y: number; zoom: number },
  width: number,
  height: number
): { x: number; y: number } => ({
  x: (width / 2 - viewport.x) / viewport.zoom,
  y: (height / 2 - viewport.y) / viewport.zoom,
});

const nodeFillRatio = (
  node: PositionedNode,
  zoom: number,
  width: number,
  height: number
): number => (node.r * 2 * zoom) / Math.min(width, height);

const centreInsideNode = (node: PositionedNode, centre: { x: number; y: number }): boolean => {
  const dx = centre.x - node.cx;
  const dy = centre.y - node.cy;
  return Math.hypot(dx, dy) <= node.r;
};

const getCandidateChildren = (layout: DiscoveryLayout, focus: DiscoveryFocus): DiscoveryNode[] => {
  if (focus.level === 'root') {
    return [...layout.groups];
  }
  if (focus.level === 'group') {
    const groupNode = layout.byId.get(`group:${focus.group}`);
    return groupNode ? [...groupNode.children] : [];
  }
  return [];
};

export const computeFocus = (params: {
  layout: DiscoveryLayout;
  previous: DiscoveryFocus;
  viewport: { x: number; y: number; zoom: number };
  width: number;
  height: number;
}): DiscoveryFocus => {
  const { layout, previous, viewport, width, height } = params;
  const centre = getWorldCentre(viewport, width, height);
  const { zoom } = viewport;

  let currentFocus = previous;

  for (let iteration = 0; iteration < MAX_ZOOM_FOCUS_ITERATIONS; iteration += 1) {
    const candidates = getCandidateChildren(layout, currentFocus);
    const drillCandidate = candidates.find(
      (node) =>
        centreInsideNode(node, centre) && nodeFillRatio(node, zoom, width, height) >= ZOOM_ENTER_RATIO
    );

    if (drillCandidate !== undefined) {
      const nextFocus = focusFromNode(drillCandidate);
      if (nextFocus !== undefined && !discoveryFocusEqual(nextFocus, currentFocus)) {
        currentFocus = nextFocus;
        continue;
      }
    }

    if (currentFocus.level === 'root') {
      break;
    }

    const focusedNode = getFocusNode(layout, currentFocus);
    if (focusedNode === undefined) {
      break;
    }

    const shouldLeave =
      nodeFillRatio(focusedNode, zoom, width, height) < ZOOM_EXIT_RATIO ||
      !centreInsideNode(focusedNode, centre);

    if (!shouldLeave) {
      break;
    }

    currentFocus = getParentFocus(currentFocus);
  }

  return currentFocus;
};