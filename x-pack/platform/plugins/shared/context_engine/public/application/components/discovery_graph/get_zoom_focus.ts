/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from './discovery_constants';
import { getDiscoveryGroupId } from './pack_discovery_layout';
import type { DiscoveryCircle, DiscoveryFocus, DiscoveryGroupId } from './discovery_types';

const TYPE_ID_PREFIX = 'type:';
const GROUP_ID_PREFIX = 'group:';
const MAX_ZOOM_FOCUS_ITERATIONS = 4;

export interface GetZoomTargetParams {
  circles: DiscoveryCircle[];
  focus: DiscoveryFocus;
  viewport: { x: number; y: number; zoom: number };
  width: number;
  height: number;
}

export interface ZoomTarget {
  focus: DiscoveryFocus;
  kiCircleId: string | undefined;
}

export const parseGroupFromCircleId = (id: string): DiscoveryGroupId | undefined => {
  if (!id.startsWith(GROUP_ID_PREFIX)) {
    return undefined;
  }
  const group = id.slice(GROUP_ID_PREFIX.length);
  if (group === 'fact' || group === 'entity') {
    return group;
  }
  return undefined;
};

export const parseTypeFromCircleId = (id: string): string | undefined => {
  if (!id.startsWith(TYPE_ID_PREFIX)) {
    return undefined;
  }
  const type = id.slice(TYPE_ID_PREFIX.length);
  return type.length > 0 ? type : undefined;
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
  viewport: GetZoomTargetParams['viewport'],
  width: number,
  height: number
): { x: number; y: number } => ({
  x: (width / 2 - viewport.x) / viewport.zoom,
  y: (height / 2 - viewport.y) / viewport.zoom,
});

const circleFillRatio = (
  circle: DiscoveryCircle,
  zoom: number,
  width: number,
  height: number
): number => (circle.r * 2 * zoom) / Math.min(width, height);

const centreInsideCircle = (circle: DiscoveryCircle, centre: { x: number; y: number }): boolean => {
  const dx = centre.x - circle.cx;
  const dy = centre.y - circle.cy;
  return Math.hypot(dx, dy) <= circle.r;
};

const getCandidateChildren = (
  circles: DiscoveryCircle[],
  focus: DiscoveryFocus
): DiscoveryCircle[] => {
  if (focus.level === 'root') {
    return circles.filter((circle) => circle.kind === 'group');
  }
  if (focus.level === 'group') {
    const groupId = `group:${focus.group}`;
    return circles.filter((circle) => circle.kind === 'type' && circle.parentId === groupId);
  }
  const typeId = `type:${focus.type}`;
  return circles.filter((circle) => circle.kind === 'ki' && circle.parentId === typeId);
};

const getFocusedCircle = (
  circles: DiscoveryCircle[],
  focus: DiscoveryFocus
): DiscoveryCircle | undefined => {
  if (focus.level === 'root') {
    return undefined;
  }
  const focusId = focus.level === 'group' ? `group:${focus.group}` : `type:${focus.type}`;
  return circles.find((circle) => circle.id === focusId);
};

const focusFromCircle = (circle: DiscoveryCircle): DiscoveryFocus | undefined => {
  if (circle.kind === 'group') {
    const group = parseGroupFromCircleId(circle.id);
    if (group === undefined) {
      return undefined;
    }
    return { level: 'group', group };
  }
  if (circle.kind === 'type') {
    const type = parseTypeFromCircleId(circle.id);
    if (type === undefined) {
      return undefined;
    }
    return { level: 'type', group: getDiscoveryGroupId(type), type };
  }
  return undefined;
};

const goUpOneFocusLevel = (focus: DiscoveryFocus): DiscoveryFocus => {
  if (focus.level === 'type') {
    return { level: 'group', group: focus.group };
  }
  return { level: 'root' };
};

export const getZoomTarget = (params: GetZoomTargetParams): ZoomTarget => {
  const { circles, focus, viewport, width, height } = params;
  const centre = getWorldCentre(viewport, width, height);
  const { zoom } = viewport;

  let currentFocus = focus;
  let kiCircleId: string | undefined;

  for (let iteration = 0; iteration < MAX_ZOOM_FOCUS_ITERATIONS; iteration += 1) {
    const candidates = getCandidateChildren(circles, currentFocus);
    const drillCandidate = candidates.filter(
      (circle) =>
        centreInsideCircle(circle, centre) &&
        circleFillRatio(circle, zoom, width, height) >= ZOOM_ENTER_RATIO
    );

    if (drillCandidate.length === 1) {
      const candidate = drillCandidate[0];
      if (candidate.kind === 'ki') {
        kiCircleId = candidate.id;
        break;
      }
      const nextFocus = focusFromCircle(candidate);
      if (nextFocus !== undefined && !discoveryFocusEqual(nextFocus, currentFocus)) {
        currentFocus = nextFocus;
        continue;
      }
    }

    if (currentFocus.level === 'root') {
      break;
    }

    const focusedCircle = getFocusedCircle(circles, currentFocus);
    if (focusedCircle === undefined) {
      break;
    }

    const shouldLeave =
      circleFillRatio(focusedCircle, zoom, width, height) < ZOOM_EXIT_RATIO ||
      !centreInsideCircle(focusedCircle, centre);

    if (!shouldLeave) {
      break;
    }

    if (currentFocus.level === 'type') {
      kiCircleId = undefined;
    }
    currentFocus = goUpOneFocusLevel(currentFocus);
  }

  return { focus: currentFocus, kiCircleId };
};
