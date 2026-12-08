/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DOT_SIZE_RATIO,
  KI_LABEL_FONT_RATIO,
  KI_MAX_RADIUS_RATIO,
  LABEL_FONT_RATIO,
  LABEL_WIDTH_RATIO,
  PACK_PADDING,
} from '../constants';
import { COLOR_PRESETS } from './palettes';
import type { DiscoveryGraphSettings } from './types';

export const DEFAULT_DISCOVERY_GRAPH_SETTINGS: DiscoveryGraphSettings = {
  layout: {
    packPadding: PACK_PADDING,
    typeSizeScale: 'sqrt',
    kiPackPadding: 0,
    kiSizeVariation: 1,
    kiPositionJitter: 1,
  },
  geometry: {
    kiMaxRadiusRatio: KI_MAX_RADIUS_RATIO,
    kiDotSizeRatio: DOT_SIZE_RATIO,
    borderWidths: { group: 1, type: 1, ki: 0 },
    shapes: { group: 'blob', type: 'blob', ki: 'circle' },
    blobLobes: 10,
    blobIrregularity: 0.25,
    blobAngleJitter: 0.15,
    blobRipples: 1,
    blobSmoothness: 1.5,
    blobSeed: 0,
  },
  colors: {
    mode: 'auto',
    light: COLOR_PRESETS.categorical.light,
    dark: COLOR_PRESETS.categorical.dark,
    fillOpacity: 0.1,
    hoverFillOpacity: 0.3,
  },
  labels: {
    positions: { group: 'inside', type: 'inside', ki: 'below' },
    fontSizeRatios: { group: LABEL_FONT_RATIO, type: LABEL_FONT_RATIO, ki: KI_LABEL_FONT_RATIO },
    widthRatio: LABEL_WIDTH_RATIO,
    minScreenFontPx: 6,
    fontWeight: 'medium',
    showCount: true,
    showKiLabels: true,
  },
  debug: {
    outlines: false,
    innerCircles: false,
    worldBounds: false,
    nodeInfo: false,
    stats: false,
  },
};
