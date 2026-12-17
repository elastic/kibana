/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { euiPaletteColorBlind } from '@elastic/eui-theme-common';
import { KbnPalette } from '../../../constants';
import { KbnColorFnPalette } from '../../../classes/color_fn_palette';

/**
 * Number of base colors in the legacy 10-color Elastic palettes, from before the vis palette was extended.
 */
export const LEGACY_VIS_PALETTE_SIZE = 10;

/**
 * Legacy 10-color Elastic categorical palette. Not selectable for new charts in the UI.
 */
export const elastic10Palette = new KbnColorFnPalette({
  id: KbnPalette.Elastic10,
  type: 'categorical',
  aliases: [],
  legacy: true,
  standalone: true,
  colorCount: LEGACY_VIS_PALETTE_SIZE,
  defaultNumberOfColors: LEGACY_VIS_PALETTE_SIZE * 3,
  name: i18n.translate('palettes.elastic10.name', {
    defaultMessage: 'Elastic',
  }),
  tag: i18n.translate('palettes.elastic10.tag', {
    defaultMessage: 'Legacy',
  }),
  colorFn: (n) =>
    euiPaletteColorBlind({
      rotations: Math.ceil(n / LEGACY_VIS_PALETTE_SIZE),
      extended: false,
    }).slice(0, n),
});
