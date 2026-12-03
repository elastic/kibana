/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../common/dreaming';

/** Type patterns requested for discovery graph type-count aggregation. */
export const DISCOVERY_GRAPH_TYPE_PATTERNS: readonly string[] = [
  `${FACT_TYPE_PREFIX}*`,
  `${ENTITY_TYPE_PREFIX}*`,
];

/** Side of the square world the graph is laid out in. All node geometry is in these units. */
export const WORLD_SIZE = 2000;

/** Pan limit: the world plus half a world of margin on every side. */
export const TRANSLATE_EXTENT: [[number, number], [number, number]] = [
  [-WORLD_SIZE * 0.5, -WORLD_SIZE * 0.5],
  [WORLD_SIZE * 1.5, WORLD_SIZE * 1.5],
];

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 40;

/** Camera animation length when flying the viewport. */
export const CAMERA_DURATION_MS = 600;

/** Fractional padding passed to React Flow `fitBounds` when flying the camera. */
export const FIT_PADDING = 0.12;

/** A circle that fills at least this share of the view's shorter side is zoomed into. */
export const ZOOM_ENTER_RATIO = 0.65;
/**
 * A focused circle that shrinks below this share of the view's shorter side is left.
 * Lower than the enter ratio on purpose: the gap is hysteresis, so the focus does not flicker.
 */
export const ZOOM_EXIT_RATIO = 0.4;

/** Cap on focus changes caused by a single viewport move, so one fast zoom can cross several levels. */
export const MAX_ZOOM_FOCUS_STEPS = 4;

/** Approximate glyph width as a multiple of the font size. */
export const LABEL_CHAR_WIDTH_EM = 0.55;

/** Title band height of a container circle, as a fraction of its radius. */
export const CONTAINER_TITLE_BAND_RATIO = 0.16;

/** Gap between a circle and a label drawn below it, as a fraction of the radius. */
export const LABEL_GAP_BELOW_RATIO = 0.15;

/** Line offset of the count under a circle label. */
export const COUNT_TSPAN_DY_EM = 1.3;
/** Size of the count relative to the label. */
export const COUNT_FONT_SIZE_EM = 0.75;

/** Circle outline widths, as fractions of the radius. */
export const STROKE_WORLD_RATIO = 0.03;
export const STROKE_DASH_WORLD_RATIO = 0.04;

/** The canvas needs an explicit height; it fills the viewport minus the page chrome above it. */
export const CANVAS_HEIGHT_OFFSET_PX = 320;
export const CANVAS_MIN_HEIGHT_PX = 360;
