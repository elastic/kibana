/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';

/** The rrweb `EventType`s that decide where a segment can be played from. */
const EVENT_TYPE_DOM_CONTENT_LOADED = 0;
const EVENT_TYPE_LOAD = 1;
export const EVENT_TYPE_FULL_SNAPSHOT = 2;
const EVENT_TYPE_META = 4;

/**
 * Events that say something about the page frame and need no snapshot before them. They are kept
 * ahead of a segment's first full snapshot, as the viewport an event of `EVENT_TYPE_META` sets is
 * the one the snapshot is drawn in.
 */
const FRAME_EVENT_TYPES: readonly number[] = [
  EVENT_TYPE_DOM_CONTENT_LOADED,
  EVENT_TYPE_LOAD,
  EVENT_TYPE_META,
];

/**
 * What the reader of a recording carries from one event to the next: the segment whose first full
 * snapshot it has read, the one being played.
 */
export type PlayingSegment = string | undefined;

/**
 * Decides whether an event of a recording is played. Every event of a segment follows its first
 * full snapshot, which draws the page the other events change, so the events a segment has before
 * that snapshot are left out: a segment that lost its first snapshot, to retention or to a record
 * that never arrived, is played from its next one, and a segment with none is not played at all.
 * Segments of a tab follow one another, so only the segment being played is tracked.
 */
export const followSegment = (
  playing: PlayingSegment,
  segmentId: string,
  event: JsonObject
): { keep: boolean; playing: PlayingSegment } => {
  if (segmentId === playing) {
    return { keep: true, playing };
  }
  if (event.type === EVENT_TYPE_FULL_SNAPSHOT) {
    return { keep: true, playing: segmentId };
  }
  return {
    keep: typeof event.type === 'number' && FRAME_EVENT_TYPES.includes(event.type),
    playing,
  };
};
