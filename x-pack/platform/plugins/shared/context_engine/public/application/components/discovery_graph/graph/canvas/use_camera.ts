/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useReactFlow, type FitBoundsOptions } from '@xyflow/react';
import { useCallback } from 'react';
import { CAMERA_DURATION_MS, FIT_PADDING, INITIAL_VIEWPORT } from '../../constants';
import { getBoundingBoxOrigin } from '../../helpers';
import type { DiscoveryFocus, DiscoveryLayout } from '../../types';

const FIT_BOUNDS_OPTIONS: FitBoundsOptions = {
  padding: FIT_PADDING,
  duration: CAMERA_DURATION_MS,
  interpolate: 'smooth',
};

export interface DiscoveryCamera {
  flyToFocus: (focus: DiscoveryFocus) => void;
}

export const useDiscoveryCamera = (layout: DiscoveryLayout): DiscoveryCamera => {
  const { fitBounds, setViewport } = useReactFlow();

  const resetViewport = useCallback(
    () => setViewport(INITIAL_VIEWPORT, { duration: CAMERA_DURATION_MS, interpolate: 'smooth' }),
    [setViewport]
  );

  const flyToFocus = useCallback(
    (focus: DiscoveryFocus) => {
      if (focus === undefined) {
        resetViewport();
        return;
      }
      const node = layout.byId.get(focus);
      if (node === undefined) {
        return;
      }
      // We can't use `fitView` here. It ignores nodes that are not rendered yet, like an edge target in another group.
      const { x, y } = getBoundingBoxOrigin(node);
      const diameter = 2 * node.r;
      fitBounds({ x, y, width: diameter, height: diameter }, FIT_BOUNDS_OPTIONS);
    },
    [fitBounds, layout, resetViewport]
  );

  return { flyToFocus };
};
