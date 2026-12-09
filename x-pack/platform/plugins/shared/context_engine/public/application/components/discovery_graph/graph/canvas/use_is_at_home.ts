/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useViewportStore } from '@xyflow/react';
import { INITIAL_VIEWPORT } from '../../constants';

const POSITION_TOLERANCE_PX = 1;
const ZOOM_TOLERANCE = 0.001;

/** Whether the camera is on the initial viewport. The animation can land a hair off the target. */
export const useIsAtHome = (): boolean =>
  // The selector returns a boolean, so the component only re-renders when it flips.
  useViewportStore(
    ({ transform: [x, y, zoom] }) =>
      Math.abs(x - INITIAL_VIEWPORT.x) < POSITION_TOLERANCE_PX &&
      Math.abs(y - INITIAL_VIEWPORT.y) < POSITION_TOLERANCE_PX &&
      Math.abs(zoom - INITIAL_VIEWPORT.zoom) < ZOOM_TOLERANCE
  );
