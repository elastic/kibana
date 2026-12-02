/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Camera animation length when flying the viewport. */
export const CAMERA_DURATION_MS = 600;

/** Fractional padding passed to React Flow `fitBounds` when flying the camera. */
export const FIT_PADDING = 0.12;

/** A circle that fills at least this share of the view's shorter side is zoomed into. */
export const ZOOM_ENTER_RATIO = 0.65;
/** A focused circle that shrinks below this share of the view's shorter side is left. */
export const ZOOM_EXIT_RATIO = 0.4;

export const MAX_LABEL_RADIUS_RATIO = {
  group: 0.22,
  type: 0.22,
} as const;

/** Approximate glyph width as a multiple of label font size (world units). */
export const LABEL_CHAR_WIDTH_EM = 0.55;

/** Label width as a fraction of circle diameter when truncating in-world labels. */
export const CIRCLE_LABEL_WIDTH_RATIO = 0.85;

export const KI_LABEL_FONT_RATIO = 0.3;
export const KI_LABEL_CHAR_WIDTH_EM = 0.55;
export const KI_LABEL_WIDTH_RATIO = 1.8;
export const KI_LABEL_GAP_BELOW_RATIO = 0.15;

export const CONTAINER_TITLE_BAND_RATIO = 0.16;
export const COUNT_TSPAN_DY_EM = 1.3;

export const LOADING_SPIN_MS = 4000;
export const STROKE_WORLD_RATIO = 0.03;
export const STROKE_DASH_WORLD_RATIO = 0.04;
export const LOADING_BORDER_WORLD_RATIO = 0.06;