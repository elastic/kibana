/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CLICK_BIN_PX,
  CLICK_MAP_MAX_PAGE_HEIGHT,
  type ClickMapBin,
  type ClickType,
} from '../../../common/click_map';

/** The size, in CSS pixels, of the page the clicks were recorded on. */
export interface ClickMapViewport {
  width: number;
  height: number;
}

/** A cell as the stage draws it: its place and size in display pixels, and how busy it is. */
export interface HeatCell {
  left: number;
  top: number;
  size: number;
  clicks: number;
  /** Between 0 (the quietest cell) and 1 (the busiest). */
  intensity: number;
}

/** The heat colour of each kind of click, so a rage click reads differently from a dead one. */
export const CLICK_TYPE_HEAT_COLORS: Record<ClickType, string> = {
  all: '#E7664C',
  rage: '#BD271E',
  dead: '#F5A700',
  error: '#9170B8',
};

/** Used when no recording gave the page's size. */
export const DEFAULT_CLICK_MAP_VIEWPORT: ClickMapViewport = { width: 1280, height: 720 };

/**
 * The cells that fall inside the viewport, placed for a stage `displayWidth` pixels wide, and the
 * number of clicks that fall outside it (below the fold, or on a page taller than the recording).
 * Intensity follows the square root of the count, so a few very busy cells don't hide the rest.
 */
export const toHeatCells = (
  bins: ClickMapBin[],
  viewport: ClickMapViewport,
  displayWidth: number
): { cells: HeatCell[]; offViewportClicks: number } => {
  const scale = displayWidth / viewport.width;
  const visible = bins.filter(({ x, y }) => x < viewport.width && y < viewport.height);
  const offViewportClicks = bins
    .filter(({ x, y }) => x >= viewport.width || y >= viewport.height)
    .reduce((total, { count }) => total + count, 0);
  const max = Math.max(1, ...visible.map(({ count }) => count));
  return {
    cells: visible.map(({ x, y, count }) => ({
      left: x * scale,
      top: y * scale,
      size: CLICK_BIN_PX * scale,
      clicks: count,
      intensity: Math.sqrt(count / max),
    })),
    offViewportClicks,
  };
};

/** The height of a stage `displayWidth` pixels wide, in the viewport's proportions. */
export const stageHeight = (viewport: ClickMapViewport, displayWidth: number): number =>
  Math.round((displayWidth * viewport.height) / viewport.width);

/**
 * The size of the page the stage draws: the recorded viewport, as tall as the lowest click needs
 * (up to `CLICK_MAP_MAX_PAGE_HEIGHT`), so clicks below the fold are drawn and not only counted.
 */
export const toPageSize = (bins: ClickMapBin[], viewport: ClickMapViewport): ClickMapViewport => {
  const lowest = Math.max(0, ...bins.map(({ y }) => y + CLICK_BIN_PX));
  return {
    width: viewport.width,
    height: Math.max(viewport.height, Math.min(lowest, CLICK_MAP_MAX_PAGE_HEIGHT)),
  };
};
