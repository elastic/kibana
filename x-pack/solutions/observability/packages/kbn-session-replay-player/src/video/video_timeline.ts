/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VideoReplayEvent } from '../model/video_events';

/** A single MP4 video clip positioned on the recording's unified timeline. */
export interface VideoSegment {
  readonly index: number;
  readonly event: VideoReplayEvent;
  readonly startTimestamp: number;
  readonly endTimestamp: number;
  readonly startOffsetMs: number;
  readonly endOffsetMs: number;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

export type VideoTimelinePosition =
  | {
      readonly kind: 'segment';
      readonly segment: VideoSegment;
      readonly localOffsetMs: number;
      readonly offsetMs: number;
    }
  | {
      readonly kind: 'gap';
      /** Segment whose frame remains visible while the playhead crosses an unrecorded gap. */
      readonly displaySegment: VideoSegment;
      readonly displayLocalOffsetMs: number;
      readonly nextSegment: VideoSegment;
      readonly offsetMs: number;
    };

/** Builds ordered timeline segments from video replay events, anchored at the earliest segment start. */
export const buildVideoSegments = (events: readonly VideoReplayEvent[]): VideoSegment[] => {
  if (events.length === 0) {
    return [];
  }
  const sorted = [...events].sort((a, b) => {
    const startDiff = a.data.payload.startTimestamp - b.data.payload.startTimestamp;
    return startDiff !== 0 ? startDiff : a.data.payload.endTimestamp - b.data.payload.endTimestamp;
  });
  const baseTimestamp = sorted[0].data.payload.startTimestamp;
  return sorted.map((event, index) => {
    const { startTimestamp, endTimestamp, width, height, mime } = event.data.payload;
    const startOffsetMs = Math.max(0, startTimestamp - baseTimestamp);
    const endOffsetMs = Math.max(startOffsetMs, endTimestamp - baseTimestamp);
    return {
      index,
      event,
      startTimestamp,
      endTimestamp,
      startOffsetMs,
      endOffsetMs,
      durationMs: endOffsetMs - startOffsetMs,
      width,
      height,
      mime,
    };
  });
};

/** Total duration of a video timeline from the first segment's start to the furthest segment's end. */
export const videoTimelineDurationMs = (segments: readonly VideoSegment[]): number =>
  segments.reduce((max, segment) => Math.max(max, segment.endOffsetMs), 0);

/** Maps a recording offset in milliseconds to the active video segment or an inter-segment gap. */
export const resolveVideoPosition = (
  segments: readonly VideoSegment[],
  rawOffsetMs: number
): VideoTimelinePosition | undefined => {
  if (segments.length === 0) {
    return undefined;
  }
  const totalDuration = videoTimelineDurationMs(segments);
  const offsetMs = Number.isFinite(rawOffsetMs)
    ? Math.min(Math.max(rawOffsetMs, 0), totalDuration)
    : 0;

  let preceding: VideoSegment | undefined;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const nextSegment = segments[i + 1];
    // Use half-open [start, end) when the next segment starts at or before this clip's end so
    // seeking to a shared boundary opens the following clip at 0 instead of an ended clip.
    const boundaryCoveredByNext =
      nextSegment !== undefined &&
      nextSegment.startOffsetMs <= segment.endOffsetMs &&
      nextSegment.endOffsetMs >= segment.endOffsetMs;
    const withinSegment = boundaryCoveredByNext
      ? offsetMs >= segment.startOffsetMs && offsetMs < segment.endOffsetMs
      : offsetMs >= segment.startOffsetMs && offsetMs <= segment.endOffsetMs;
    if (withinSegment) {
      return {
        kind: 'segment',
        segment,
        localOffsetMs: offsetMs - segment.startOffsetMs,
        offsetMs,
      };
    }
    if (offsetMs < segment.startOffsetMs) {
      if (preceding) {
        return {
          kind: 'gap',
          displaySegment: preceding,
          displayLocalOffsetMs: preceding.durationMs,
          nextSegment: segment,
          offsetMs,
        };
      }
      return {
        kind: 'segment',
        segment,
        localOffsetMs: 0,
        offsetMs: segment.startOffsetMs,
      };
    }
    if (!preceding || segment.endOffsetMs >= preceding.endOffsetMs) {
      preceding = segment;
    }
  }

  const last = preceding ?? segments[segments.length - 1];
  return {
    kind: 'segment',
    segment: last,
    localOffsetMs: last.durationMs,
    offsetMs: last.endOffsetMs,
  };
};
