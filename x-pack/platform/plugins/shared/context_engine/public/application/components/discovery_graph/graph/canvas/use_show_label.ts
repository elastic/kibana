/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { useViewportStore } from '@xyflow/react';

/** Whether a label of `fontSize` world units is at least EUI's smallest font size on screen. */
export const useShowLabel = (fontSize: number): boolean => {
  const { euiTheme } = useEuiTheme();
  const minFontSizePx = euiTheme.base * euiTheme.font.scale.xxxs;

  // The selector returns a boolean, so the node only re-renders when it crosses the threshold.
  return useViewportStore(({ transform }) => fontSize * transform[2] >= minFontSizePx);
};
