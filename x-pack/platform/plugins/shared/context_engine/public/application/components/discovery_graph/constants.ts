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

/** Fractional padding passed to React Flow `fitView` when flying the camera. */
export const FIT_PADDING = 0.12;

/** Gap between packed groups and types, in world units. */
export const PACK_PADDING = 170;

/** Label width as a fraction of the circle radius. */
export const LABEL_WIDTH_RATIO = 1.7;
/** Label font size as a fraction of the circle radius. */
export const LABEL_FONT_RATIO = 0.22;

/** Circle outline width, as a fraction of the radius. */
export const STROKE_WORLD_RATIO = 0.03;

/** Largest KI node radius, as a fraction of its type's radius. Keeps dots the same size on screen. */
export const KI_MAX_RADIUS_RATIO = 0.18;

/** Diameter of a KI dot, as a fraction of its packed circle. */
export const DOT_SIZE_RATIO = 0.15;

/** The canvas needs an explicit height; it fills the viewport minus the page chrome above it. */
export const CANVAS_HEIGHT_OFFSET_PX = 320;
export const CANVAS_MIN_HEIGHT_PX = 360;
