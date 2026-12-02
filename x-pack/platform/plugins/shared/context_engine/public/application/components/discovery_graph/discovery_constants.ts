/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Camera animation length; bubbles delay their fade-in to land as it ends. */
export const CAMERA_DURATION_MS = 600;

/** Fractional padding passed to React Flow `fitBounds` when flying the camera. */
export const FIT_PADDING = 0.12;

/** A circle that fills at least this share of the view's shorter side is zoomed into. */
export const ZOOM_ENTER_RATIO = 0.65;
/** A focused circle that shrinks below this share of the view's shorter side is left. */
export const ZOOM_EXIT_RATIO = 0.4;

export const MIN_ON_SCREEN_LABEL_PX = 9;
export const KI_MIN_ON_SCREEN_LABEL_PX = 7;

export const TARGET_LABEL_SCREEN_PX = {
  group: 22,
  type: 15,
} as const;

export const MAX_LABEL_RADIUS_RATIO = {
  group: 0.22,
  type: 0.22,
} as const;

export const KI_RECT_WIDTH_RATIO = 1.8;
export const KI_RECT_HEIGHT_RATIO = 0.87;
export const KI_CORNER_RADIUS_RATIO = 0.22;
export const KI_LABEL_FONT_RATIO = 0.3;
export const KI_LABEL_CHAR_WIDTH_EM = 0.55;

export const CONTAINER_TITLE_BAND_RATIO = 0.16;
export const KI_LABEL_OFFSET_BELOW_RATIO = 0.1;
export const COUNT_TSPAN_DY_EM = 1.3;

export const OPACITY_TRANSITION_MS = 300;
export const LOADING_SPIN_MS = 4000;
export const LOADING_BORDER_SCREEN_PX = 3;
export const STROKE_SCREEN_PX = 1.5;
export const STROKE_DASH_SCREEN_PX = 2;