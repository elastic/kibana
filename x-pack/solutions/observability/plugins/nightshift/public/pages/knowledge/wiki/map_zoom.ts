/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 6;
/** A click on a zoom button, or a double click on empty space, is one step of this much. */
export const ZOOM_STEP = 1.4;

/**
 * How much zoom one wheel delta gives. The map used 0.0015 per pixel; it is now 0.003, twice as
 * fast, so one mouse-wheel tick (about 100 px) is a 1.35x step and a whole map to one team's
 * neighbourhood takes four to six ticks.
 */
export const WHEEL_RATE = 0.003;
/** Trackpad pinch arrives as a wheel event with ctrl held and tiny deltas; it keeps its own rate. */
export const PINCH_RATE = 0.008;
/** The most one event can move, in pixels, so a fast flick cannot jump past the entries. */
export const WHEEL_CAP = 120;
export const PINCH_CAP = 25;

const LINE_HEIGHT = 16;

export interface WheelLike {
  deltaY: number;
  /** 0 pixels, 1 lines, 2 pages, as in the DOM. */
  deltaMode: number;
  ctrlKey: boolean;
}

/** The delta in pixels whatever the device reported: lines and pages become pixels. */
export const wheelPixels = (event: WheelLike, pageHeight = 800): number =>
  event.deltaMode === 1
    ? event.deltaY * LINE_HEIGHT
    : event.deltaMode === 2
      ? event.deltaY * pageHeight
      : event.deltaY;

/** The factor to multiply the zoom by for one wheel event: above 1 zooms in (wheel up). */
export const wheelZoomFactor = (event: WheelLike, pageHeight = 800): number => {
  const cap = event.ctrlKey ? PINCH_CAP : WHEEL_CAP;
  const rate = event.ctrlKey ? PINCH_RATE : WHEEL_RATE;
  const delta = Math.max(-cap, Math.min(cap, wheelPixels(event, pageHeight)));
  return Math.exp(-delta * rate);
};

/** Zoom by `factor` keeping the point (px, py) where it is, within the zoom limits. */
export const zoomToward = (
  current: { x: number; y: number; k: number },
  factor: number,
  px: number,
  py: number
) => {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor));
  const ratio = k / current.k;
  return { k, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
};
