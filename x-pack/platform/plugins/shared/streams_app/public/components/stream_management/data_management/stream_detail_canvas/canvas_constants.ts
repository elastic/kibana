/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DESTINATION_NODE_TYPE,
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  SOURCE_NODE_TYPE,
} from './types';

/**
 * Background dot grid spacing (px). Column/row gaps are multiples of this so
 * nodes and connectors align to the same visual grid.
 */
export const GRID_SIZE = 16;

export const SNAP_SIZE = 12;

/** Center-to-center horizontal distance between successive layout columns (px). */
export const COLUMN_GAP = 360;

export const ROW_GAP = 176;

/** Viewport zoom bounds for the canvas. */
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 2;

/**
 * Padding applied when fitting the graph into the viewport. Bottom padding is
 * an absolute clearance so nodes stay above the floating toolbar; a fractional
 * value is not enough once the toolbar is overlaid on the pane.
 */
export const FIT_VIEW_PADDING = {
  top: 0.12,
  left: 0.15,
  right: 0.15,
  bottom: '128px',
} as const;

/** Animation duration (ms) for the fit-to-screen control. */
export const FIT_VIEW_DURATION = 400;

/**
 * Comfortable margin (px, in flow coordinates) kept around the graph bounds when
 * bounding how far the canvas can be panned, so people can move a little past
 * the content but never drift into infinite empty space.
 */
export const PAN_MARGIN = 500;

/** Fixed card widths (px) for each node kind; the single source of truth used
 * by both the node components and the pan-bound estimate below. */
export const SOURCE_NODE_WIDTH = 246;
// Wide enough for the stats footer in the worst case, all on one row: a rate such as `12.5k/s`, a
// latency such as `999ms`, and the `Failures` badge. It also fits the badges of all four signals on
// one row, which need 266 of the 278 inside the padding.
// The columns of the layout are `COLUMN_GAP` apart, center to center, so this does not move them.
export const DESTINATION_NODE_WIDTH = 312;
export const ROUTING_NODE_WIDTH = 172;
// Fits a rate such as `999.9k/s` with the stale icon beside it.
export const PROCESSING_NODE_WIDTH = 118;

/**
 * Revisit whenever a card gains or loses a content row.
 */
// Source and destination cards share the rows of `NodeCardLayout`: the name beside its icon box
// (24), the signals (24) and the subtitle (16), with a gap of 4 between rows, inside the card's
// vertical padding and border (26). The stats footer adds 32 (a 24 row, its 4 margin and the 4
// gap). A direct source and a node still to be configured have no footer, so their cards are
// shorter than the height the layout reserves. A source shows its type under the name (16) and
// has no subtitle row.
export const SOURCE_NODE_HEIGHT = 126;
// The index count of an Elasticsearch destination adds a line (16) under the name. A destination
// without one is shorter than the height the layout reserves.
export const DESTINATION_NODE_HEIGHT = 146;
/** A routing card with a single rule. Each extra rule adds a row. */
export const ROUTING_NODE_HEIGHT = 96;
// Two lines of stats (32) plus the card's vertical padding and border (10).
export const PROCESSING_NODE_HEIGHT = 42;

export const NODE_HEIGHT_BY_TYPE: Readonly<Record<string, number>> = {
  [SOURCE_NODE_TYPE]: SOURCE_NODE_HEIGHT,
  [DESTINATION_NODE_TYPE]: DESTINATION_NODE_HEIGHT,
  [ROUTING_NODE_TYPE]: ROUTING_NODE_HEIGHT,
  [PROCESSING_NODE_TYPE]: PROCESSING_NODE_HEIGHT,
};

/**
 * Fallback node footprint (px) used when computing the pan bounds before React
 * Flow has measured a node's real DOM size. Derived from the widest card so the
 * estimate never undershoots the real content.
 */
export const NODE_WIDTH_ESTIMATE = Math.max(SOURCE_NODE_WIDTH, DESTINATION_NODE_WIDTH);
export const NODE_HEIGHT_ESTIMATE = Math.max(SOURCE_NODE_HEIGHT, DESTINATION_NODE_HEIGHT);

/** Minimap overview dimensions (px), matching the prototype. */
export const MINIMAP_WIDTH = 150;
export const MINIMAP_HEIGHT = 90;

export const MINIMAP_MASK_COLOR = 'rgba(105, 112, 125, 0.14)';

/** Opacity of faded nodes and edges: outside the hovered flow, or unable to take the dragged line. */
export const FLOW_DIMMED_OPACITY = 0.2;

/** Fade duration (ms) when the flow highlight is applied or cleared. */
export const FLOW_HIGHLIGHT_TRANSITION_MS = 120;
