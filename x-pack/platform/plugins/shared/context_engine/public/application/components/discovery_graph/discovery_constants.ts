/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Camera animation length; bubbles delay their fade-in to land as it ends. */
export const CAMERA_DURATION_MS = 600;

/** Most decorative preview dots drawn inside a circle. */
export const MAX_PREVIEW_DOTS = 10;

/** A circle that fills at least this share of the view's shorter side is zoomed into. */
export const ZOOM_ENTER_RATIO = 0.65;
/** A focused circle that shrinks below this share of the view's shorter side is left. */
export const ZOOM_EXIT_RATIO = 0.4;
