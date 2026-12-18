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
  /** Lines between a selected KI and the KIs it references. */
  edge: string;
}

// Taken from the design, EUI has no dark tokens for them.
const DARK_CANVAS_COLORS: Omit<CanvasColors, 'edge'> = { background: '#0A1730', grid: '#182A4E' };

/** Canvas background, grid and edge colors. The background also rings the KI dots. */
export const useCanvasColors = (): CanvasColors => {
  const {
    colorMode,
    euiTheme: { colors },
  } = useEuiTheme();
  const edge = colors.borderStrongAccent;

  if (colorMode === COLOR_MODES_STANDARD.dark) {
    return { ...DARK_CANVAS_COLORS, edge };
  }
  return { background: colors.backgroundBasePrimary, grid: colors.backgroundLightPrimary, edge };
};
