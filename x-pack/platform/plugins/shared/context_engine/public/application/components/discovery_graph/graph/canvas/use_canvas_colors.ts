/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, useEuiTheme } from '@elastic/eui';

export interface CanvasColors {
  background: string;
  grid: string;
}

// Taken from the design, EUI has no dark tokens for them.
const DARK_CANVAS_COLORS: CanvasColors = { background: '#0A1730', grid: '#182A4E' };

/** Canvas background and grid colors. The background also rings the KI dots. */
export const useCanvasColors = (): CanvasColors => {
  const {
    colorMode,
    euiTheme: { colors },
  } = useEuiTheme();

  if (colorMode === COLOR_MODES_STANDARD.dark) {
    return DARK_CANVAS_COLORS;
  }
  return { background: colors.backgroundBasePrimary, grid: colors.backgroundLightPrimary };
};
