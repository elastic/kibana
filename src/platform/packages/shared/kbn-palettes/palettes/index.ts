/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { KbnPalettes } from '../classes/palettes';
import {
  elasticPalette,
  elasticLinesPalette,
  getNeutralPalette,
  severityPalette,
} from './categorical';
import {
  elastic10Palette,
  elasticClassicPalette,
  elasticLineOptimizedLegacyPalette,
  kibana4Palette,
  kibana7Palette,
} from './legacy/categorical';
import {
  compareToPalette,
  complementaryPalette,
  coolPalette,
  grayPalette,
  greenPalette,
  redPalette,
  statusPalette,
  temperaturePalette,
  warmPalette,
} from './gradient';
export { logLevelPalette } from './semantic';

const darkKbnPalettes = new KbnPalettes(
  [
    elasticPalette,
    elastic10Palette,
    elasticLinesPalette,
    elasticLineOptimizedLegacyPalette,
    severityPalette,
    kibana7Palette,
    kibana4Palette,
    getNeutralPalette(true),
    complementaryPalette,
    coolPalette,
    grayPalette,
    greenPalette,
    redPalette,
    statusPalette,
    temperaturePalette,
    warmPalette,
    elasticClassicPalette,
    compareToPalette,
  ],
  elasticPalette
);

const lightKbnPalettes = new KbnPalettes(
  [
    elasticPalette,
    elastic10Palette,
    elasticLinesPalette,
    elasticLineOptimizedLegacyPalette,
    severityPalette,
    kibana7Palette,
    kibana4Palette,
    getNeutralPalette(false),
    complementaryPalette,
    coolPalette,
    grayPalette,
    greenPalette,
    redPalette,
    statusPalette,
    temperaturePalette,
    warmPalette,
    elasticClassicPalette,
    compareToPalette,
  ],
  elasticPalette
);

export const getPalettes = (darkMode: boolean) => (darkMode ? darkKbnPalettes : lightKbnPalettes);

export { elasticPalette, elasticLinesPalette } from './categorical';
export { elastic10Palette, elasticLineOptimizedLegacyPalette } from './legacy/categorical';
export { getLegacyKbnPalettes } from './legacy';
export * from './get_kbn_palettes';
