/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useReactFlow, type FitViewOptions } from '@xyflow/react';
import { useCallback } from 'react';
import {
  CAMERA_DURATION_MS,
  FIT_PADDING,
  INITIAL_VIEWPORT,
  MAX_ZOOM,
  MIN_ZOOM,
} from '../../constants';
import type { DiscoveryFocus } from '../../types';

const FIT_VIEW_OPTIONS: FitViewOptions = {
  padding: FIT_PADDING,
  duration: CAMERA_DURATION_MS,
  interpolate: 'smooth',
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
};

export interface DiscoveryCamera {
  flyToFocus: (focus: DiscoveryFocus) => void;
}

export const useDiscoveryCamera = (): DiscoveryCamera => {
  const { fitView, setViewport } = useReactFlow();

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
      fitView({ ...FIT_VIEW_OPTIONS, nodes: [{ id: focus }] });
    },
    [fitView, resetViewport]
  );

  return { flyToFocus };
};
