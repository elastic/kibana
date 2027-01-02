/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getDevicePixels } from './device_pixel_budget';
import { getBrowserZoom } from './get_browser_zoom';

/** The screenshotting plugin's default viewport width, used when a layout has no usable size. */
export const FALLBACK_CAPTURE_WIDTH = 1950;

/**
 * Widest layout page-render-service is sent. A guard while the service's output pixel budget and
 * memory changes roll out: until they are live on every cluster, its browser container runs out of
 * memory on wide captures. Covers ultrawide and 4K/5K windows; a wider window lays out at this width.
 */
export const PAGE_RENDER_MAX_CAPTURE_WIDTH = 7680;

/** The parts of a report's layout params that size its capture. */
export interface CaptureLayout {
  id?: string;
  dimensions?: { width: number; height: number };
}

export interface CaptureViewport {
  /** Layout width in CSS pixels. */
  width: number;
  /** Device pixels per CSS pixel. */
  zoom: number;
  /** Output pixels, from the size measured in the user's browser, or undefined for the fallback. */
  devicePixels?: number;
}

/**
 * Sizes a capture the way the screenshotting plugin's layouts do: `preserve_layout` and `canvas`
 * lay out at the size measured in the user's browser, zoomed by `getBrowserZoom` of that size.
 * Anything else, or those layouts without a usable size, falls back to 1950px at zoom 1. A width
 * over `maxWidth` lays out at `maxWidth`, and the zoom is decided on that size.
 */
export const getCaptureViewport = (
  layout: CaptureLayout | undefined,
  { maxWidth = Infinity }: { maxWidth?: number } = {}
): CaptureViewport => {
  const fallback = { width: FALLBACK_CAPTURE_WIDTH, zoom: 1 };
  const layoutId = layout?.id ?? 'print';
  const dimensions = layout?.dimensions;
  if ((layoutId !== 'preserve_layout' && layoutId !== 'canvas') || !dimensions) {
    return fallback;
  }

  // Integer sizes, rounded the same way the screenshotting plugin rounds them.
  const measuredWidth = Math.round(dimensions.width);
  const height = Math.round(dimensions.height);
  if (
    !Number.isFinite(measuredWidth) ||
    !Number.isFinite(height) ||
    measuredWidth < 1 ||
    height < 1
  ) {
    return fallback;
  }

  const width = Math.min(measuredWidth, maxWidth);

  const zoom = getBrowserZoom({ width, height });
  return { width, zoom, devicePixels: getDevicePixels({ width, height }, zoom) };
};
