/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_KI_PAGE_SIZE } from '../../../../common/constants';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../common/dreaming';

/** Type patterns requested for discovery graph type-count aggregation. */
export const DISCOVERY_GRAPH_TYPE_PATTERNS: readonly string[] = [
  `${FACT_TYPE_PREFIX}*`,
  `${ENTITY_TYPE_PREFIX}*`,
];

/** Biggest types drawn per group; more circles than this make the canvas too slow. */
export const MAX_TYPES_PER_GROUP = MAX_KI_PAGE_SIZE;

/** Side of the square world the graph is laid out in. All node geometry is in these units. */
export const WORLD_SIZE = 2000;

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 100;

/** Camera position on load, and where the reset control and zooming out to the top level return to. */
export const INITIAL_VIEWPORT = { x: 0, y: 0, zoom: 0.2 };

/** Camera animation length when flying the viewport. */
export const CAMERA_DURATION_MS = 600;

/** Animation length of a single zoom in/out button click. */
export const ZOOM_STEP_DURATION_MS = 200;

/** Fractional padding passed to React Flow `fitView` when flying the camera. */
export const FIT_PADDING = 0.12;

/** A circle filling at least this share of the viewport's shorter side is zoomed into (disclosure). */
export const ZOOM_ENTER_RATIO = 0.65;
/** A focused circle shrinking below this share of the viewport's shorter side is left. */
export const ZOOM_EXIT_RATIO = 0.4;

/** Gap between packed groups and types, in world units. */
export const PACK_PADDING = 170;

/**
 * CSS variable on the canvas that holds the current zoom. Labels and borders divide by it to keep
 * the same size on screen at every zoom, without re-rendering the nodes.
 */
export const ZOOM_CSS_VARIABLE = '--discoveryGraphZoom';

/** Smallest on-screen radius, in px, of a type cell with room for its label. */
export const TYPE_LABEL_MIN_RADIUS_PX = 40;

/** Smallest on-screen radius, in px, of a KI cell with room for its label. */
export const KI_LABEL_MIN_RADIUS_PX = 44;

/** KIs are packed inside this fraction of their type's radius, so they stay inside the diamond. */
export const KI_AREA_RATIO = 0.6;

/**
 * KI dot radius, as a fraction of its type's radius. It doesn't depend on the KI count, so dots
 * look the same size whenever a type is focused. Small enough for `MAX_KI_PAGE_SIZE` dots to fit.
 */
export const KI_DOT_RADIUS_RATIO = 0.02;

/**
 * Pack weight of a KI is `KI_PACK_WEIGHT_MIN + KI_PACK_WEIGHT_SPREAD * hash`, so it falls in
 * [0.3, 1.7). Equal weights pack into a rigid grid; the variation makes it look organic.
 */
export const KI_PACK_WEIGHT_MIN = 0.3;
export const KI_PACK_WEIGHT_SPREAD = 1.4;
/** The canvas needs an explicit height; it fills the viewport minus the page chrome above it. */
const CANVAS_HEIGHT_OFFSET_PX = 400;
const CANVAS_MIN_HEIGHT_PX = 360;

/** Shared by the canvas, its loading skeleton and the empty state so they all match. */
export const CANVAS_HEIGHT = `max(${CANVAS_MIN_HEIGHT_PX}px, calc(100vh - ${CANVAS_HEIGHT_OFFSET_PX}px))`;
