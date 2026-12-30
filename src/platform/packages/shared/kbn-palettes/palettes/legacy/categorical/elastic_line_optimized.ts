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
import { getLineOptimizedColors, repeatColors } from '../../categorical/elastic_lines';
import { LEGACY_VIS_PALETTE_SIZE } from './elastic_10';

/**
 * Legacy 10-color line palette. Color assignments store palette positions, so this must keep producing
 * the same colors for saved charts. Not selectable for new charts.
 */
export const elasticLineOptimizedLegacyPalette = new KbnColorFnPalette({
  id: KbnPalette.ElasticLineOptimizedLegacy,
  type: 'categorical',
  aliases: [KbnPalette.ElasticLines10],
  legacy: true,
  standalone: true,
  colorCount: LEGACY_VIS_PALETTE_SIZE,
  defaultNumberOfColors: LEGACY_VIS_PALETTE_SIZE * 3,
  name: i18n.translate('palettes.elasticLineOptimized.name', {
    defaultMessage: 'Elastic (lines)',
  }),
  tag: i18n.translate('palettes.elasticLineOptimized.tag', {
    defaultMessage: 'Legacy',
  }),
  colorFn: (n) =>
    repeatColors(
      getLineOptimizedColors(
        euiPaletteColorBlind({ extended: false }).slice(0, LEGACY_VIS_PALETTE_SIZE)
      ),
      n
    ),
});
