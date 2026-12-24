/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useViewportStore } from '@xyflow/react';

/** Whether a radius of `r` world units is at least `minRadiusPx` on screen. */
export const useIsLargeOnScreen = (r: number, minRadiusPx: number): boolean =>
  // The selector returns a boolean, so the node only re-renders when it crosses the threshold.
  useViewportStore(({ transform }) => r * transform[2] >= minRadiusPx);
