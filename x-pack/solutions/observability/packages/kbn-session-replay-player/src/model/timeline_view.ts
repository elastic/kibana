/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { idleRangeAt } from './idle_ranges';
import type { IdleRange } from './idle_ranges';
import type { TimelineIndex } from './timeline_index';

export interface TimelineView {
  /** Full length shown on the timeline, which can exceed what has loaded. */
  durationMs: number;
  startTimestamp?: number;
  /** Offset up to which events have loaded; absent until there is at least one event. */
  loadedEndMs?: number;
  idleRanges: readonly IdleRange[];
  /** The playhead is inside a stretch without user activity. */
  isInactive: boolean;
}

interface TimelineViewInput {
  index?: Pick<TimelineIndex, 'size' | 'durationMs' | 'startTimestamp' | 'idleRanges'>;
  /** What the host declared about the recording, used until everything has loaded. */
  meta?: { startTimestamp: number; endTimestamp: number };
  loadingComplete: boolean;
  offsetMs: number;
}

/**
 * What the timeline and clock show. The declared length stands in for the unloaded part until
 * loading completes, after which only what was loaded counts.
 */
export const deriveTimelineView = ({
  index,
  meta,
  loadingComplete,
  offsetMs,
}: TimelineViewInput): TimelineView => {
  const declaredMs = meta ? Math.max(meta.endTimestamp - meta.startTimestamp, 0) : 0;
  const idleRanges = index?.idleRanges() ?? [];
  return {
    durationMs: Math.max(index?.durationMs ?? 0, loadingComplete ? 0 : declaredMs),
    startTimestamp: index?.startTimestamp ?? meta?.startTimestamp,
    loadedEndMs: index && index.size > 0 ? index.durationMs : undefined,
    idleRanges,
    isInactive: idleRangeAt(idleRanges, offsetMs) !== undefined,
  };
};
