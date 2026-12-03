/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getViewportForBounds, useReactFlow } from '@xyflow/react';
import { useCallback } from 'react';
import { CAMERA_DURATION_MS, FIT_PADDING, MAX_ZOOM, MIN_ZOOM } from '../../constants';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../../types';
import { getCircleBounds } from '../geometry';
import { getFocusId } from '../focus/focus';

export interface DiscoveryCameraFlyOptions {
  duration?: number;
}

export type DiscoveryCamera = ReturnType<typeof useDiscoveryCamera>;

/** Circle diameter as a fraction of the viewport's shorter side after `fitBounds` with FIT_PADDING. */
export const getDiscoveryNodeFillRatioAfterFit = (
  node: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>,
  width: number,
  height: number,
  {
    minZoom = MIN_ZOOM,
    maxZoom = MAX_ZOOM,
    padding = FIT_PADDING,
  }: {
    minZoom?: number;
    maxZoom?: number;
    padding?: number;
  } = {}
): number => {
  const bounds = getCircleBounds(node);
  const { zoom } = getViewportForBounds(bounds, width, height, minZoom, maxZoom, padding);
  return (node.r * 2 * zoom) / Math.min(width, height);
};

export const useDiscoveryCamera = (layout: DiscoveryLayout) => {
  const { fitBounds } = useReactFlow();

  const flyToNode = useCallback(
    (node: DiscoveryNode, opts: DiscoveryCameraFlyOptions = {}) => {
      const duration = opts.duration ?? CAMERA_DURATION_MS;
      fitBounds(getCircleBounds(node), {
        padding: FIT_PADDING,
        duration,
        interpolate: 'smooth',
      });
    },
    [fitBounds]
  );

  const flyToFocus = useCallback(
    (focus: DiscoveryFocus, opts: DiscoveryCameraFlyOptions = {}) => {
      const duration = opts.duration ?? CAMERA_DURATION_MS;
      if (focus.length === 0) {
        fitBounds(layout.worldBounds, {
          padding: FIT_PADDING,
          duration,
          interpolate: 'smooth',
        });
        return;
      }
      const focusNode = layout.byId.get(getFocusId(focus));
      if (focusNode === undefined) {
        return;
      }
      flyToNode(focusNode, opts);
    },
    [fitBounds, flyToNode, layout]
  );

  return { flyToNode, flyToFocus };
};
