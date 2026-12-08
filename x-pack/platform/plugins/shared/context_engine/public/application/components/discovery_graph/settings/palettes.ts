/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ColorPalette, ColorPresetId } from './types';

/** Every color falls back to the EUI theme. */
export const EUI_PALETTE: ColorPalette = {
  groupFacts: undefined,
  groupEntities: undefined,
  type: undefined,
  ki: undefined,
  border: undefined,
  label: undefined,
  canvasBackground: undefined,
  canvasPattern: undefined,
};

interface PalettePair {
  light: ColorPalette;
  dark: ColorPalette;
}

export const COLOR_PRESETS: Record<ColorPresetId, PalettePair> = {
  eui: { light: EUI_PALETTE, dark: EUI_PALETTE },
  categorical: {
    light: { ...EUI_PALETTE, groupFacts: '#6092C0', groupEntities: '#D36086', ki: '#54B399' },
    dark: { ...EUI_PALETTE, groupFacts: '#7FB0E0', groupEntities: '#E88AA8', ki: '#6FD0B5' },
  },
  // Okabe-Ito palette: distinguishable under the common color vision deficiencies.
  colorBlindSafe: {
    light: { ...EUI_PALETTE, groupFacts: '#0072B2', groupEntities: '#E69F00', ki: '#CC79A7' },
    dark: { ...EUI_PALETTE, groupFacts: '#56B4E9', groupEntities: '#F0E442', ki: '#CC79A7' },
  },
};
