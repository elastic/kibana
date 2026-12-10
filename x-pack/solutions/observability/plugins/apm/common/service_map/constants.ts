/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// eslint-disable-next-line @elastic/eui/no-restricted-eui-imports -- This is common code (client+server), useEuiTheme cannot be used here
import { euiLightVars as theme } from '@kbn/ui-theme';

export const MINIMUM_GROUP_SIZE = 4;

export const DEFAULT_EDGE_COLOR = theme.euiColorMediumShade;
export const DEFAULT_EDGE_STROKE_WIDTH = 1;

export const DEFAULT_MARKER_SIZE = 12;
export const DEFAULT_EDGE_STYLE = {
  stroke: DEFAULT_EDGE_COLOR,
  strokeWidth: DEFAULT_EDGE_STROKE_WIDTH,
} as const;

/** Service names that should be filtered out */
export const FORBIDDEN_SERVICE_NAMES = ['constructor'];
export const SERVICE_MAP_TIMEOUT_ERROR = 'ServiceMapTimeoutError';

/**
 * Span types and subtypes that should NOT be grouped.
 * Key is span type, value is array of subtypes ('all' means all subtypes).
 */
export const NONGROUPED_SPANS: Record<string, string[]> = {
  aws: ['servicename'],
  cache: ['all'],
  db: ['all'],
  external: ['graphql', 'grpc', 'websocket'],
  template: ['handlebars'],
};

// 'external' with 'http' subtype are groupable nodes used in the tests
export const GROUPABLE_SPAN_TYPE = 'external';
export const GROUPABLE_SPAN_SUBTYPE = 'http';

/**
 * Failure rate at or above this share is a warning on the service map (amber ring / text).
 * Below it, a non-zero rate stays a low (grey) signal.
 */
export const FAILURE_RATE_WARNING = 0.01;

/**
 * Failure rate at or above this share is a problem on the service map (red ring / text).
 */
export const FAILURE_RATE_DANGER = 0.05;

/**
 * Below this many requests over the map range, a failure rate is noise and stays uncoloured
 * (one failure of five reads as 20%).
 */
export const MIN_REQUESTS_FOR_FAILURE_RATE = 20;

/**
 * A service whose throughput is below this share of the map's median is drawn faded (idle).
 * Relative, not a fixed rate: on a quiet estate every service would be below any fixed rate.
 */
export const IDLE_SHARE_OF_MEDIAN = 0.1;

/** Opacity for idle (low-traffic) service nodes. */
export const IDLE_NODE_OPACITY = 0.5;

// Node dimensions for React Flow service map (circle for services, square for closed groups)
export const SERVICE_NODE_SIZE = 56;
export const DEPENDENCY_NODE_DIAMOND_SIZE = 48;
/** Max width for service / group labels and badge rows under the node. */
export const NODE_LABEL_MAX_WIDTH = 220;

/** Border width (px) for service and dependency nodes when not selected. */
export const NODE_BORDER_WIDTH_DEFAULT = 3;
/** Border width (px) for service and dependency nodes when selected. */
export const NODE_BORDER_WIDTH_SELECTED = 4;
// When rotated 45deg, the diagonal becomes the width/height: size * sqrt(2)
export const DEPENDENCY_NODE_DIAMOND_CONTAINER_SIZE = Math.ceil(
  DEPENDENCY_NODE_DIAMOND_SIZE * Math.SQRT2
);

// Dagre layout constants
/**
 * Width of the slot the layout gives each node (px): that of the widest node drawn, whose label is
 * `NODE_LABEL_MAX_WIDTH` wide, with 10 px of the node's frame on each side.
 */
export const NODE_WIDTH = 240;
/**
 * Height of the slot the layout gives each node (px): that of the tallest node drawn, a closed group
 * with badges, its label, member count and stats.
 */
export const NODE_HEIGHT = 170;
export const RANK_SEPARATION = 48;
export const NODE_SEPARATION = 32;
export const GRAPH_MARGIN = 50;

/** Space between the members of an open group and the edge of its box. */
export const GROUP_BOX_PADDING = 24;

/** Room at the top of an open group's box for its label and close button. */
export const GROUP_BOX_HEADER_HEIGHT = 48;

/** Space kept between two nodes when a dropped node pushes the nodes it overlaps out of the way. */
export const NODE_COLLISION_GAP = 16;

/**
 * Class of the part of the box of an open group that moves the group when it is dragged. The rest
 * of the box lets the pointer through to the map, so the map can still be panned over a big box.
 */
export const GROUP_BOX_DRAG_HANDLE_CLASS_NAME = 'serviceMapGroupBoxDragHandle';

/**
 * From this many members, an open group whose own layout is much longer than it is wide (see
 * `FOLD_ASPECT_RATIO_THRESHOLD`) packs its members into a grid. Members with few or no calls
 * between them would otherwise line up in one long row or column.
 */
export const GROUP_BOX_GRID_MIN_MEMBER_COUNT = 6;

/**
 * Below this node count the service map is never folded into serpentine bands: small maps already
 * fit the viewport, and folding them just adds visual noise.
 */
export const FOLD_MIN_NODE_COUNT = 12;

/**
 * Only fold a Dagre layout when its long axis is at least this many times its short axis. A graph
 * that is already roughly square (within this ratio) is left untouched.
 */
export const FOLD_ASPECT_RATIO_THRESHOLD = 2.5;

/**
 * Target aspect ratio (long axis / short axis) of the folded serpentine *cell grid* — that is, the
 * ranks-per-band × band-count grid, sizing each rank as one cell. `1` aims for a square grid; the
 * band count is derived from this and the rank count so the choice stays stable even when a few
 * ranks fan out far taller than the rest (those outliers must not stretch the bands back out into a
 * near-straight line). Kept at a square target so deep chains fold into a compact block rather than
 * a few very long rows.
 */
export const FOLD_TARGET_ASPECT_RATIO = 1.0;

/**
 * Fraction of edges that must connect adjacent ranks (Dagre layers) before folding is allowed.
 * Folding wraps the rank axis, so layouts whose edges mostly hop between neighbouring ranks stay
 * clean; graphs with many long-range edges are left as the standard Dagre layout to avoid turning
 * those edges into long diagonals.
 */
export const FOLD_MIN_LOCAL_EDGE_FRACTION = 0.6;
