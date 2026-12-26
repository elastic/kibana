/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isFullSnapshotEvent, isMetaEvent } from '../model/replay_event_guards';
import { isVideoReplayEvent } from '../model/video_events';
import type { ReplayEvent, ReplayThumbnailSnapshot } from '../types';

/**
 * Picks what a thumbnail needs from the start of a recording: either the first video segment of an
 * Android B2 recording, or the recorded viewport and first full snapshot of an rrweb recording.
 * Returns `undefined` when neither is present, so a host can show a placeholder.
 */
export const extractThumbnailSnapshot = (
  events: readonly ReplayEvent[]
): ReplayThumbnailSnapshot | undefined => {
  const videoEvent = events.find(isVideoReplayEvent);
  if (videoEvent) {
    const { width, height } = videoEvent.data.payload;
    return { viewport: { width, height }, videoEvent };
  }
  const meta = events.find(isMetaEvent);
  const fullSnapshot = events.find(isFullSnapshotEvent);
  if (!meta || !fullSnapshot) {
    return undefined;
  }
  const { width, height } = meta.data;
  if (!(width > 0) || !(height > 0)) {
    return undefined;
  }
  return { viewport: { width, height }, fullSnapshot };
};
