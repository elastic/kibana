/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getViewportForBounds, useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { getFocusNode } from './compute_reveal';
import { CAMERA_DURATION_MS, FIT_PADDING } from './discovery_constants';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from './discovery_types';

export interface DiscoveryCameraFlyOptions {
  duration?: number;
}

export interface DiscoveryFitBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_MIN_ZOOM = 0.1;
const DEFAULT_MAX_ZOOM = 40;

export const getDiscoveryNodeFitBounds = (
  node: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>
): DiscoveryFitBounds => ({
  x: node.cx - node.r,
  y: node.cy - node.r,
  width: node.r * 2,
  height: node.r * 2,
});

/** Circle diameter as a fraction of the viewport's shorter side after `fitBounds` with FIT_PADDING. */
export const getDiscoveryNodeFillRatioAfterFit = (
  node: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>,
  width: number,
  height: number,
  {
    minZoom = DEFAULT_MIN_ZOOM,
    maxZoom = DEFAULT_MAX_ZOOM,
    padding = FIT_PADDING,
  }: {
    minZoom?: number;
    maxZoom?: number;
    padding?: number;
  } = {}
): number => {
  const bounds = getDiscoveryNodeFitBounds(node);
  const { zoom } = getViewportForBounds(
    bounds,
    width,
    height,
    minZoom,
    maxZoom,
    padding
  );
  return (node.r * 2 * zoom) / Math.min(width, height);
};

export const useDiscoveryCamera = (layout: DiscoveryLayout | undefined) => {
  const { fitBounds } = useReactFlow();

  const flyToNode = useCallback(
    (node: DiscoveryNode, opts: DiscoveryCameraFlyOptions = {}) => {
      const duration = opts.duration ?? CAMERA_DURATION_MS;
      fitBounds(getDiscoveryNodeFitBounds(node), {
        padding: FIT_PADDING,
        duration,
        interpolate: 'smooth',
      });
    },
    [fitBounds]
  );

  const flyToFocus = useCallback(
    (focus: DiscoveryFocus, opts: DiscoveryCameraFlyOptions = {}) => {
      if (layout === undefined) {
        return;
      }
      const duration = opts.duration ?? CAMERA_DURATION_MS;
      if (focus.level === 'root') {
        fitBounds(layout.worldBounds, {
          padding: FIT_PADDING,
          duration,
          interpolate: 'smooth',
        });
        return;
      }
      const focusNode = getFocusNode(layout, focus);
      if (focusNode === undefined) {
        return;
      }
      flyToNode(focusNode, opts);
    },
    [fitBounds, flyToNode, layout]
  );

  return { flyToNode, flyToFocus };
};