/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findIdleRanges, IDLE_THRESHOLD_MS } from './idle_ranges';
import type { IdleRange } from './idle_ranges';

/** Appends `values` to a sorted list, sorting again only when they arrive out of order. */
const appendSorted = (target: number[], values: readonly number[]): void => {
  if (values.length === 0) {
    return;
  }
  const previousEnd = target[target.length - 1];
  target.push(...values);
  const appendedInOrder =
    (previousEnd === undefined || values[0] >= previousEnd) &&
    values.every((value, position) => position === 0 || value >= values[position - 1]);
  if (!appendedInOrder) {
    target.sort((a, b) => a - b);
  }
};

/** A continuous stretch of recorded activity (e.g. a video segment), in epoch milliseconds. */
export interface ActiveSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Inactive gaps outside the covered `spans` within `[start, start + durationMs]`, in offsets from
 * `start`. Used for video recordings where continuous video segments are active rather than sparse
 * DOM input events.
 */
const idleRangesFromSpans = (
  spans: readonly ActiveSpan[],
  start: number,
  durationMs: number,
  thresholdMs: number
): IdleRange[] => {
  if (!(durationMs > 0) || spans.length === 0) {
    return [];
  }
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const ranges: IdleRange[] = [];
  let cursor = 0;
  for (const span of sorted) {
    const spanStart = Math.min(Math.max(span.start - start, 0), durationMs);
    const spanEnd = Math.min(Math.max(span.end - start, spanStart), durationMs);
    if (spanStart - cursor > thresholdMs) {
      ranges.push({ startMs: cursor, endMs: spanStart });
    }
    if (spanEnd > cursor) {
      cursor = spanEnd;
    }
  }
  if (durationMs - cursor > thresholdMs) {
    ranges.push({ startMs: cursor, endMs: durationMs });
  }
  return ranges;
};

/**
 * Sorted timestamps of the events handed to the player. Duration, idle skipping and marker
 * placement read from this index so they stay correct while pages are still being appended.
 */
export class TimelineIndex {
  private timestamps: number[] = [];
  /** The timestamps of the events that record something the viewer did. */
  private activityTimestamps: number[] = [];
  /** Continuous spans (such as MP4 video segments) that count as active in their entirety. */
  private activeSpans: ActiveSpan[] = [];
  private version = 0;
  private idleCache?: { version: number; thresholdMs: number; ranges: IdleRange[] };

  public get size(): number {
    return this.timestamps.length;
  }

  public get startTimestamp(): number | undefined {
    return this.timestamps[0];
  }

  public get endTimestamp(): number | undefined {
    return this.timestamps[this.timestamps.length - 1];
  }

  /** Milliseconds between the first and the last known event. */
  public get durationMs(): number {
    const start = this.startTimestamp;
    const end = this.endTimestamp;
    return start === undefined || end === undefined ? 0 : end - start;
  }

  /**
   * @param timestamps Timestamps of every event of the page.
   * @param activityTimestamps The timestamps, out of those, of the events the viewer caused.
   * @param activeSpans Continuous active spans (e.g. video segments) that should not be marked idle.
   */
  public add(
    timestamps: readonly number[],
    activityTimestamps: readonly number[] = [],
    activeSpans: readonly ActiveSpan[] = []
  ): void {
    if (timestamps.length === 0) {
      return;
    }
    appendSorted(this.timestamps, timestamps);
    appendSorted(this.activityTimestamps, activityTimestamps);
    if (activeSpans.length > 0) {
      this.activeSpans.push(...activeSpans);
    }
    this.version += 1;
  }

  /**
   * The stretches of the recording without user activity, in offsets from its start. The result
   * is reused until another page is added.
   */
  public idleRanges(thresholdMs: number = IDLE_THRESHOLD_MS): readonly IdleRange[] {
    const start = this.startTimestamp;
    if (start === undefined) {
      return [];
    }
    if (this.idleCache?.version === this.version && this.idleCache.thresholdMs === thresholdMs) {
      return this.idleCache.ranges;
    }
    const ranges =
      this.activeSpans.length > 0
        ? idleRangesFromSpans(this.activeSpans, start, this.durationMs, thresholdMs)
        : findIdleRanges({
            activityOffsetsMs: this.activityTimestamps.map((timestamp) => timestamp - start),
            durationMs: this.durationMs,
            thresholdMs,
          });
    this.idleCache = { version: this.version, thresholdMs, ranges };
    return ranges;
  }

  /** The earliest known timestamp strictly after `timestamp`, if any. */
  public firstTimestampAfter(timestamp: number): number | undefined {
    let low = 0;
    let high = this.timestamps.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.timestamps[middle] <= timestamp) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return this.timestamps[low];
  }
}
