/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Viewport } from '@xyflow/react';
import { ZOOM_ENTER_RATIO, ZOOM_EXIT_RATIO } from '../../constants';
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

const getWorldCenter = (
  viewport: Viewport,
  width: number,
  height: number
): { x: number; y: number } => ({
  x: (width / 2 - viewport.x) / viewport.zoom,
  y: (height / 2 - viewport.y) / viewport.zoom,
});

const nodeFillRatio = (node: PositionedNode, zoom: number, width: number, height: number): number =>
  (node.r * 2 * zoom) / Math.min(width, height);

const centerInsideNode = (node: PositionedNode, center: { x: number; y: number }): boolean =>
  Math.hypot(center.x - node.cx, center.y - node.cy) <= node.r;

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

  const center = getWorldCenter(viewport, width, height);
  const { zoom } = viewport;
  const focusPathIds = new Set(getFocusPath(layout, focus).map(({ id }) => id));

  const isRevealed = (node: DiscoveryNode): boolean => {
    if (!centerInsideNode(node, center)) {
      return false;
    }
    // Hysteresis: nodes on the current focus path use the lower exit threshold.
    const threshold = focusPathIds.has(node.id) ? ZOOM_EXIT_RATIO : ZOOM_ENTER_RATIO;
    return nodeFillRatio(node, zoom, width, height) >= threshold;
  };

  const findRevealedChild = (parentId: DiscoveryFocus): DiscoveryNode | undefined =>
    layout.nodes.find((node) => node.parentId === parentId && isRevealed(node));

  let revealed: DiscoveryFocus;
  for (
    let node = findRevealedChild(undefined);
    node !== undefined;
    node = findRevealedChild(node.id)
  ) {
    revealed = node.id;
  }

  return revealed;
};
