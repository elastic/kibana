/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { useStore } from '@xyflow/react';
import { useDiscoveryGraphSettings } from '../../settings/settings_context';

/** Whether a label of `fontSize` world units is at least the configured minimum on screen. */
export const useShowLabel = (fontSize: number): boolean => {
  const { euiTheme } = useEuiTheme();
  const {
    settings: {
      labels: { minScreenFontPx },
    },
  } = useDiscoveryGraphSettings();
  const minFontSizePx = minScreenFontPx ?? euiTheme.base * euiTheme.font.scale.xxxs;

  // The selector returns a boolean, so the node only re-renders when it crosses the threshold.
  return useStore(({ transform }) => fontSize * transform[2] >= minFontSizePx);
};
