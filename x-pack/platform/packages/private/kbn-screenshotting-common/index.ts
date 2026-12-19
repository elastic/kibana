/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type { CaptureSize } from './src/get_browser_zoom';
export {
  DEFAULT_ZOOM,
  MAX_CAPTURE_DEVICE_WIDTH_PX,
  MAX_HEIGHT_PX,
  MAX_SCALED_AREA_PX,
  getBrowserZoom,
} from './src/get_browser_zoom';
export {
  MAX_DEVICE_PIXELS,
  getDevicePixels,
  isWithinDevicePixelBudget,
} from './src/device_pixel_budget';
export type { CaptureLayout, CaptureViewport } from './src/capture_viewport';
export {
  FALLBACK_CAPTURE_WIDTH,
  PAGE_RENDER_MAX_CAPTURE_WIDTH,
  getCaptureViewport,
} from './src/capture_viewport';
