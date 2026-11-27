/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReplayMarker, ReplayMarkerStyles } from '../types';
import { positionMarkers, splitsLine } from './marker_layout';

/** A break is left out where it would leave less than this much of a segment visible. */
/** Pixels cut from each side of a break between segments. */
export const DEFAULT_BREAK_OFFSET_PX = 1;

const MIN_VISIBLE_SEGMENT_PX = 2;

/** A stretch of the seekbar, between the markers that divide it. */
export interface LineSegment {
  readonly id: string;
  readonly startPx: number;
  readonly endPx: number;
  /** The colour of the marker that starts the segment; absent for the theme's colour. */
  readonly color?: string;
}

/** A gap in the seekbar, centred on the marker that starts a segment. */
export interface LineBreak {
  readonly id: string;
  readonly positionPx: number;
  /** How far the gap reaches to each side of the position. */
  readonly halfWidthPx: number;
}

export interface LineLayout {
  readonly segments: readonly LineSegment[];
  readonly breaks: readonly LineBreak[];
}

const NO_SEGMENTS: LineLayout = { segments: [], breaks: [] };

/**
 * Divides the seekbar at each marker of a kind that `splitsLine`. Every segment runs to the next
 * marker, the last to the end, and the stretch before the first marker has no colour of its own.
 * The segments are contiguous, so the time axis stays continuous; a break only paints over it.
 * Merging never affects this: every marker divides the line, however close.
 */
export const layoutLineSegments = (
  markers: readonly ReplayMarker[],
  {
    startTimestamp,
    endTimestamp,
    widthPx,
    styles,
  }: {
    startTimestamp: number;
    endTimestamp: number;
    widthPx: number;
    styles: ReplayMarkerStyles | undefined;
  }
): LineLayout => {
  const durationMs = endTimestamp - startTimestamp;
  if (!(durationMs > 0) || !(widthPx > 0)) {
    return NO_SEGMENTS;
  }
  const splitting = positionMarkers(
    markers.filter(({ kind }) => splitsLine(styles, kind)),
    { startTimestamp, endTimestamp, styles }
  ).map((positioned) => ({
    ...positioned,
    positionPx: (positioned.offsetMs / durationMs) * widthPx,
  }));
  if (splitting.length === 0) {
    return NO_SEGMENTS;
  }

  const segments: LineSegment[] = [];
  if (splitting[0].positionPx > 0) {
    segments.push({ id: 'before-first', startPx: 0, endPx: splitting[0].positionPx });
  }
  splitting.forEach(({ marker, color, positionPx }, index) => {
    const endPx = splitting[index + 1]?.positionPx ?? widthPx;
    if (endPx > positionPx) {
      segments.push({ id: marker.id, startPx: positionPx, endPx, color });
    }
  });

  const breaks: LineBreak[] = [];
  let visibleFromPx = 0;
  for (const { marker, positionPx } of splitting) {
    const halfWidthPx = Math.max(
      styles?.[marker.kind]?.breakOffsetPx ?? DEFAULT_BREAK_OFFSET_PX,
      0
    );
    if (
      halfWidthPx > 0 &&
      positionPx > 0 &&
      positionPx < widthPx &&
      positionPx - halfWidthPx - visibleFromPx >= MIN_VISIBLE_SEGMENT_PX
    ) {
      breaks.push({ id: marker.id, positionPx, halfWidthPx });
      visibleFromPx = positionPx + halfWidthPx;
    }
  }
  const lastBreak = breaks[breaks.length - 1];
  if (
    lastBreak &&
    widthPx - (lastBreak.positionPx + lastBreak.halfWidthPx) < MIN_VISIBLE_SEGMENT_PX
  ) {
    breaks.pop();
  }

  return { segments, breaks };
};
