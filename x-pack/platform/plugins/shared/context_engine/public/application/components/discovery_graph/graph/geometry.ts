/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LABEL_CHAR_WIDTH_EM } from '../constants';

export interface Point {
  x: number;
  y: number;
}

export interface Circle {
  cx: number;
  cy: number;
  r: number;
}

/** React Flow viewport: where the world origin sits on screen, and the zoom factor. */
export interface Viewport extends Point {
  zoom: number;
}

/** A viewport plus the size of the canvas it is shown in, in screen pixels. */
export interface View {
  viewport: Viewport;
  width: number;
  height: number;
}

/**
 * Converts a screen point to a world point. React Flow draws world `(x, y)` at screen
 * `(x * zoom + viewport.x, y * zoom + viewport.y)`; this inverts that.
 */
export const screenToWorld = (point: Point, { x, y, zoom }: Viewport): Point => ({
  x: (point.x - x) / zoom,
  y: (point.y - y) / zoom,
});

/** The world point shown at the middle of the canvas. */
export const getViewCentre = ({ viewport, width, height }: View): Point =>
  screenToWorld({ x: width / 2, y: height / 2 }, viewport);

/**
 * Share of the canvas's shorter side taken up by the circle's on-screen diameter.
 * 1 means the circle exactly fills the canvas.
 */
export const getFillRatio = ({ r }: Pick<Circle, 'r'>, { viewport, width, height }: View): number =>
  (2 * r * viewport.zoom) / Math.min(width, height);

/** Whether the point is inside the circle: its distance to the centre is at most the radius. */
export const isPointInCircle = (point: Point, { cx, cy, r }: Circle): boolean =>
  Math.hypot(point.x - cx, point.y - cy) <= r;

/** Characters that fit in `width`, taking a glyph to be `LABEL_CHAR_WIDTH_EM` of the font size wide. */
export const getMaxChars = (width: number, fontSize: number): number =>
  Math.max(1, Math.floor(width / (fontSize * LABEL_CHAR_WIDTH_EM)));

/** The square that just contains the circle. */
export const getCircleBounds = ({ cx, cy, r }: Circle) => ({
  x: cx - r,
  y: cy - r,
  width: r * 2,
  height: r * 2,
});
