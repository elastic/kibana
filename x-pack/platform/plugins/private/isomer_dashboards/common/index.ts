/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const API_BASE = '/internal/isomer_dashboards';
/** The HTML view is a page a browser opens, so it's an HTTP resource rather than an internal API. */
export const VIEW_BASE = '/isomer_dashboards';

/** The page a dashboard draws on without a screen width, in CSS pixels: the charts pack's. */
export const PAGE_WIDTH = 960;

/** The widths an on-screen dashboard is taken at, in CSS pixels. */
export const SCREEN_WIDTH = { min: 320, max: 2400 } as const;

/** The `snapshot` frame that tells a `grid` the page's width: the Kibana card, padded by `size.l` (24 px). */
export const DASHBOARD_FRAME = 'dashboard';
const PAGE_PADDING = 24;
/** The widest grid a page follows the screen to. */
export const MAX_GRID_WIDTH = 1600;

/**
 * The page for a dashboard shown `screenWidth` wide: its grid as wide as Kibana's, so panels keep their aspect, from
 * the default page's grid up to {@link MAX_GRID_WIDTH}.
 */
export const pageOf = (screenWidth?: number): { width: number; gridWidth: number } => {
  const gridWidth = Math.min(
    MAX_GRID_WIDTH,
    Math.max(PAGE_WIDTH - 2 * PAGE_PADDING, Math.round(screenWidth ?? 0))
  );
  return { width: gridWidth + 2 * PAGE_PADDING, gridWidth };
};

/** The largest composition the draw route takes, after the flyout's gzip is undone. */
export const DRAW_MAX_BYTES = 20_000_000;
