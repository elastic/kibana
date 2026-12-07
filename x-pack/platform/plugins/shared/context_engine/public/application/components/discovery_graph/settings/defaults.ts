/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DOT_SIZE_RATIO,
  KI_MAX_RADIUS_RATIO,
  LABEL_FONT_RATIO,
  LABEL_WIDTH_RATIO,
  PACK_PADDING,
} from '../constants';
import { EUI_PALETTE } from './palettes';
import type { DiscoveryGraphSettings } from './types';

/** Reproduces the graph as it looked before the settings existed. */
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
    // KI dots had no outline before the settings existed.
    borderWidths: { group: 1, type: 1, ki: 0 },
    shapes: { group: 'circle', type: 'circle', ki: 'circle' },
    blobLobes: 7,
    blobIrregularity: 0.6,
    blobAngleJitter: 0.5,
    blobRipples: 0.3,
    blobSmoothness: 1,
    blobSeed: 0,
  },
  colors: {
    mode: 'auto',
    light: EUI_PALETTE,
    dark: EUI_PALETTE,
    fillOpacity: 0.1,
    hoverFillOpacity: 0.05,
  },
  labels: {
    circleLabelPosition: 'inside',
    fontSizeRatio: LABEL_FONT_RATIO,
    widthRatio: LABEL_WIDTH_RATIO,
    minScreenFontPx: undefined,
    fontWeight: 'medium',
    showCount: true,
    showKiLabels: true,
  },
  debug: {
    outlines: false,
    worldBounds: false,
    nodeInfo: false,
    stats: false,
  },
};
