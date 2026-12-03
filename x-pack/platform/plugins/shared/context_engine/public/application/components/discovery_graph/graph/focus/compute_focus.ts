/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ZOOM_FOCUS_STEPS, ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from '../../constants';
import type { DiscoveryFocus, DiscoveryLayout } from '../../types';
import type { View, Viewport } from '../geometry';
import { getFillRatio, getViewCentre, isPointInCircle } from '../geometry';
import { LEVELS } from '../levels';
import { focusEqual, getFocusId, getParentFocus } from './focus';

const stepFocus = (layout: DiscoveryLayout, focus: DiscoveryFocus, view: View): DiscoveryFocus => {
  const centre = getViewCentre(view);
  const focusId = getFocusId(focus);

  const drillTarget = layout.nodes
    .filter((node) => node.parentId === focusId)
    .find(
      (node) =>
        LEVELS[node.level].isFocusable &&
        isPointInCircle(centre, node) &&
        getFillRatio(node, view) >= ZOOM_ENTER_RATIO
    );

  if (drillTarget !== undefined) {
    return [...focus, drillTarget.id];
  }

  if (focus.length === 0) {
    return focus;
  }

  const focused = layout.byId.get(focusId);
  if (focused === undefined) {
    return focus;
  }

  // Hysteresis: exit only below ZOOM_EXIT_RATIO, not at the enter threshold.
  if (getFillRatio(focused, view) < ZOOM_EXIT_RATIO || !isPointInCircle(centre, focused)) {
    return getParentFocus(focus);
  }

  return focus;
};

/** Re-apply focus until stable so one zoom gesture can cross several hierarchy levels. */
const settleFocus = (
  layout: DiscoveryLayout,
  focus: DiscoveryFocus,
  view: View,
  stepsLeft: number
): DiscoveryFocus => {
  if (stepsLeft <= 0) {
    return focus;
  }
  const next = stepFocus(layout, focus, view);
  if (focusEqual(next, focus)) {
    return focus;
  }
  return settleFocus(layout, next, view, stepsLeft - 1);
};

export const computeFocus = (params: {
  layout: DiscoveryLayout;
  previous: DiscoveryFocus;
  viewport: Viewport;
  width: number;
  height: number;
}): DiscoveryFocus => {
  const { layout, previous, viewport, width, height } = params;
  const view: View = { viewport, width, height };
  return settleFocus(layout, previous, view, MAX_ZOOM_FOCUS_STEPS);
};
