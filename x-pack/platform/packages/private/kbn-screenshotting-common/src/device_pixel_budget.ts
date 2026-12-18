/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CaptureSize } from './get_browser_zoom';
import { getBrowserZoom } from './get_browser_zoom';

/**
 * Most output pixels (width × height × zoom²) page-render-service renders in one report.
 *
 * Measured on the service's browser container (6Gi, strip capture): a 64-panel dashboard at
 * this size peaks at about 5.1GB. The service enforces the same budget and answers 422 over it.
 */
export const MAX_DEVICE_PIXELS = 100_000_000;

/** Output pixels a capture of `size` at `zoom` produces. */
export const getDevicePixels = ({ width, height }: CaptureSize, zoom: number): number =>
  width * height * zoom * zoom;

/** Whether a page-render capture of `size`, at the zoom `getBrowserZoom` picks, fits the budget. */
export const isWithinDevicePixelBudget = (size: CaptureSize): boolean =>
  getDevicePixels(size, getBrowserZoom(size)) <= MAX_DEVICE_PIXELS;
