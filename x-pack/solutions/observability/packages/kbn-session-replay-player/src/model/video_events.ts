/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EventType } from '@rrweb/types';
import type { ReplayEvent } from '../types';

export const VIDEO_REPLAY_TAG = 'video';

const ALLOWED_VIDEO_MIMES: ReadonlySet<string> = new Set(['video/mp4']);

/** Encoded video segment payload emitted by mobile B2 (`mp4/h264`) session replay. */
export interface VideoReplayPayload {
  readonly mime: string;
  readonly codecs?: string;
  readonly width: number;
  readonly height: number;
  readonly startTimestamp: number;
  readonly endTimestamp: number;
  readonly frameCount?: number;
  /** Same-origin URL path serving the raw MP4 bytes (must start with `/` and not `//`). */
  readonly url: string;
}

/** Custom replay event (`type: 5`, `data.tag: 'video'`) carrying one standalone MP4 video segment. */
export interface VideoReplayEvent {
  readonly type: EventType.Custom;
  readonly timestamp: number;
  readonly data: {
    readonly tag: typeof VIDEO_REPLAY_TAG;
    readonly payload: VideoReplayPayload;
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

/**
 * Whether `value` is a safe same-origin URL path (`/`-rooted, not protocol-relative `//` or `/\`),
 * so `<video src>` stays within CSP `'self'` and cannot fetch remote, `blob:`, or `data:` URLs.
 */
export const isSafeSameOriginVideoUrl = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 1 &&
  value.startsWith('/') &&
  !value.startsWith('//') &&
  !value.startsWith('/\\') &&
  !CONTROL_CHAR_PATTERN.test(value);

/** Whether `event` is a valid mobile B2 MP4 video segment envelope. */
export const isVideoReplayEvent = (event: ReplayEvent): event is VideoReplayEvent => {
  if (event.type !== EventType.Custom || !isRecord(event.data)) {
    return false;
  }
  if (event.data.tag !== VIDEO_REPLAY_TAG || !isRecord(event.data.payload)) {
    return false;
  }
  const { payload } = event.data;
  if (
    typeof payload.mime !== 'string' ||
    !ALLOWED_VIDEO_MIMES.has(payload.mime.toLowerCase()) ||
    !isPositiveFinite(payload.width) ||
    !isPositiveFinite(payload.height) ||
    !isFiniteNumber(payload.startTimestamp) ||
    !isFiniteNumber(payload.endTimestamp) ||
    payload.endTimestamp < payload.startTimestamp ||
    !isSafeSameOriginVideoUrl(payload.url)
  ) {
    return false;
  }
  return true;
};

/** Whether a stream of replay events is a video-segment recording rather than rrweb DOM snapshots. */
export const isVideoRecording = (events: readonly ReplayEvent[]): boolean =>
  events.some(isVideoReplayEvent);
