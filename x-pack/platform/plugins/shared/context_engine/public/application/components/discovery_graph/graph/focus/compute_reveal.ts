/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Viewport } from '@xyflow/react';
import { MAX_ZOOM, ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from '../../constants';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../../types';
import { getFocusPath } from './focus';

type PositionedNode = Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>;

export interface ComputeRevealParams {
  layout: DiscoveryLayout;
  /** Focus the camera was at before this viewport change. */
  focus: DiscoveryFocus;
  viewport: Viewport;
  width: number;
  height: number;
}

/** Pane center in world units. React Flow does the same calculation internally. */
const getWorldCenter = (
  viewport: Viewport,
  width: number,
  height: number
): { x: number; y: number } => ({
  x: (width / 2 - viewport.x) / viewport.zoom,
  y: (height / 2 - viewport.y) / viewport.zoom,
});

interface Camera {
  /** Pane center in world units. */
  center: { x: number; y: number };
  zoom: number;
  /** Pane size in px. */
  width: number;
  height: number;
}

/** Circle's on-screen width as a share of the canvas's smaller side: 0.5 is half of it, 1 fills it. */
const nodeFillRatio = (node: PositionedNode, { zoom, width, height }: Camera): number =>
  (node.r * 2 * zoom) / Math.min(width, height);

/** Inside the circle when the distance to its middle, sqrt(dx² + dy²), is at most the radius. */
const centerInsideNode = (node: PositionedNode, center: { x: number; y: number }): boolean =>
  Math.hypot(center.x - node.cx, center.y - node.cy) <= node.r;

/**
 * Tiny circles get a lower threshold: the best fill they reach at MAX_ZOOM, minus this margin.
 */
const REVEAL_SAFETY_MARGIN = 0.05;

const isRevealed = (node: DiscoveryNode, camera: Camera, isOnFocusPath: boolean): boolean => {
  if (!centerInsideNode(node, camera.center)) {
    return false;
  }
  // Hysteresis: nodes on the current focus path use the lower exit threshold, so the focus
  // doesn't flicker when the zoom hovers around a single value.
  const threshold = isOnFocusPath ? ZOOM_EXIT_RATIO : ZOOM_ENTER_RATIO;
  // A tiny circle can't fill the viewport even at MAX_ZOOM. Shrink both thresholds by the same
  // factor so they stay reachable and keep the gap between enter and exit.
  const maxFill = nodeFillRatio(node, { ...camera, zoom: MAX_ZOOM });
  const reachableFill = maxFill * (1 - REVEAL_SAFETY_MARGIN);
  const scale = Math.min(1, reachableFill / ZOOM_ENTER_RATIO);
  return nodeFillRatio(node, camera) >= threshold * scale;
};

/** Derives the focus from the camera: the deepest circle under the screen center that fills enough of the viewport. */
export const computeReveal = ({
  layout,
  focus,
  viewport,
  width,
  height,
}: ComputeRevealParams): DiscoveryFocus => {
  if (width <= 0 || height <= 0) {
    return focus;
  }

  const camera: Camera = {
    center: getWorldCenter(viewport, width, height),
    zoom: viewport.zoom,
    width,
    height,
  };
  const focusPathIds = new Set(getFocusPath(layout, focus).map(({ id }) => id));

  const findRevealedChild = (parentId: DiscoveryFocus): DiscoveryNode | undefined =>
    layout.nodes.find(
      (node) => node.parentId === parentId && isRevealed(node, camera, focusPathIds.has(node.id))
    );

  // Go down one level at a time while a child clears its threshold. The last level reached wins.
  const findDeepestRevealed = (parentId: DiscoveryFocus): DiscoveryFocus => {
    const child = findRevealedChild(parentId);
    return child === undefined ? parentId : findDeepestRevealed(child.id);
  };

  return findDeepestRevealed(undefined);
};
