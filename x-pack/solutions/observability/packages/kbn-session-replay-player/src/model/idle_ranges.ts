/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A stretch without user activity longer than this is inactive. */
export const IDLE_THRESHOLD_MS = 4_000;

/** A stretch of the recording in which the person did nothing, in offsets from its start. */
export interface IdleRange {
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * The inactive stretches of a recording: the gaps longer than `thresholdMs` between the start, each
 * user action and the end. The start and the end count as activity, so a recording that opens on a
 * page nobody touches, or ends on one, has an inactive stretch there too.
 *
 * @param activityOffsetsMs Offsets of the user actions, sorted ascending.
 */
export const findIdleRanges = ({
  activityOffsetsMs,
  durationMs,
  thresholdMs = IDLE_THRESHOLD_MS,
}: {
  activityOffsetsMs: readonly number[];
  durationMs: number;
  thresholdMs?: number;
}): IdleRange[] => {
  if (!(durationMs > 0)) {
    return [];
  }
  const ranges: IdleRange[] = [];
  let previous = 0;
  const consider = (next: number) => {
    const bounded = Math.min(Math.max(next, previous), durationMs);
    if (bounded - previous > thresholdMs) {
      ranges.push({ startMs: previous, endMs: bounded });
    }
    previous = bounded;
  };
  for (const offset of activityOffsetsMs) {
    consider(offset);
  }
  consider(durationMs);
  return ranges;
};

/**
 * The range that contains `offsetMs`: its start is included, its end is not. Binary search over
 * ranges sorted by start, as `findIdleRanges` returns them. Every pass either returns or moves
 * `low` above or `high` below the middle it just inspected, so the window shrinks each time and the
 * loop ends after at most log2(n) + 1 passes.
 */
export const idleRangeAt = (
  ranges: readonly IdleRange[],
  offsetMs: number
): IdleRange | undefined => {
  if (!Number.isFinite(offsetMs)) {
    return undefined;
  }
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const range = ranges[middle];
    if (offsetMs < range.startMs) {
      high = middle - 1;
    } else if (offsetMs >= range.endMs) {
      low = middle + 1;
    } else {
      return range;
    }
  }
  return undefined;
};
