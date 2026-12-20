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
  /** Base64-encoded MP4 container bytes. */
  readonly data: string;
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
    typeof payload.data !== 'string' ||
    payload.data.length === 0
  ) {
    return false;
  }
  return true;
};

/** Whether a stream of replay events is a video-segment recording rather than rrweb DOM snapshots. */
export const isVideoRecording = (events: readonly ReplayEvent[]): boolean =>
  events.some(isVideoReplayEvent);

/** Decodes a base64-encoded video segment to raw bytes, returning `undefined` on malformed input. */
export const decodeBase64ToBytes = (base64: string): Uint8Array<ArrayBuffer> | undefined => {
  const normalized = base64.replace(/\s+/g, '');
  if (normalized.length === 0) {
    return undefined;
  }
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return undefined;
  }
};

/** Builds a `blob:` object URL for a video segment payload; caller must revoke it via `revokeVideoBlobUrl`. */
export const createVideoBlobUrl = (payload: VideoReplayPayload): string | undefined => {
  if (typeof URL.createObjectURL !== 'function') {
    return undefined;
  }
  const bytes = decodeBase64ToBytes(payload.data);
  if (!bytes || bytes.byteLength === 0) {
    return undefined;
  }
  const blob = new Blob([bytes], { type: payload.mime });
  return URL.createObjectURL(blob);
};

/** Revokes a `blob:` object URL when supported by the runtime. */
export const revokeVideoBlobUrl = (url: string): void => {
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
};
