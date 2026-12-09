/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { idleRangeAt } from './idle_ranges';
import type { IdleRange } from './idle_ranges';

/**
 * Offset to seek to when skipping inactivity: the end of the inactive stretch the playhead is in.
 * Returns `undefined` when the playhead is not inactive, or when the stretch runs to the end of what
 * has loaded while more pages are coming (`isLoadingComplete` is false), since its real end is not
 * known yet. rrweb's own `skipInactive` needs pointer events, which these recordings often lack.
 */
export const skipIdleTargetMs = ({
  ranges,
  offsetMs,
  durationMs,
  isLoadingComplete,
}: {
  ranges: readonly IdleRange[];
  offsetMs: number;
  durationMs: number;
  isLoadingComplete: boolean;
}): number | undefined => {
  if (!Number.isFinite(offsetMs) || offsetMs < 0) {
    return undefined;
  }
  const range = idleRangeAt(ranges, offsetMs);
  if (!range || (!isLoadingComplete && range.endMs >= durationMs)) {
    return undefined;
  }
  return range.endMs;
};
