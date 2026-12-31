/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { EdotLog } from '../../edot_shared/edot_log';
import { between, pick, randomHex } from '../../edot_shared/random';
import {
  MOBILE_REPLAY_FORMAT_MP4_H264,
  MOBILE_REPLAY_VIDEO_EVENT_TYPE,
  type EdotReactNativeClient,
} from '../edot_react_native_client';

/** Default segment duration in `ReplayConfiguration.DEFAULT_SEGMENT_DURATION_MS` (PR #1017). */
export const DEFAULT_MOBILE_SEGMENT_DURATION_MS = 15_000;
export const DEFAULT_ANDROID_SEGMENT_DURATION_MS = DEFAULT_MOBILE_SEGMENT_DURATION_MS;

/** Default chunk ceiling in `ReplayConfiguration.DEFAULT_MAX_CHUNK_BYTES` (PR #1017). */
export const DEFAULT_MOBILE_MAX_CHUNK_BYTES = 262_144;
export const DEFAULT_ANDROID_MAX_CHUNK_BYTES = DEFAULT_MOBILE_MAX_CHUNK_BYTES;

export interface MobileVideoSample {
  readonly mime: string;
  readonly codecs: string;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Base64-encoded (NO_WRAP) standalone MP4 bytes. */
  readonly data: string;
}
export type AndroidVideoSample = MobileVideoSample;

export interface MobileReplayScreenChange {
  readonly timestamp: number;
  readonly name: string;
}
export type AndroidReplayScreenChange = MobileReplayScreenChange;

export interface EdotMobileReplayOptions {
  readonly client: EdotReactNativeClient;
  /** Epoch milliseconds when recording begins. */
  readonly start: number;
  /** Epoch milliseconds when recording ends. */
  readonly end: number;
  readonly trigger: 'sampled' | 'error';
  readonly random: () => number;
  /** Screen transitions during the session, used to populate `screen.name`. */
  readonly screens?: readonly MobileReplayScreenChange[];
  /** Target duration per finalized MP4 clip, in ms (default: 15,000 ms). */
  readonly segmentDurationMs?: number;
  /** Maximum UTF-8 byte length per `elastic.replay.event` body before chunking (default: 262,144). */
  readonly maxChunkBytes?: number;
  /** Optional custom MP4 sample; defaults to the bundled real mobile B2 capture. */
  readonly sampleVideo?: MobileVideoSample;
  /** Optional explicit segment UUID; defaults to a deterministic v4 UUID from `random`. */
  readonly segmentId?: string;
}
export type EdotAndroidReplayOptions = EdotMobileReplayOptions;

const SAMPLE_MP4_PATH = join(__dirname, 'fixtures', 'android_b2_sample.mp4');
let cachedSampleVideo: MobileVideoSample | undefined;

/** Loads the bundled real mobile B2 H.264 MP4 fixture (540x1200 portrait, avc1.42E01E, 7 frames). */
export const getDefaultMobileVideoSample = (): MobileVideoSample => {
  if (!cachedSampleVideo) {
    cachedSampleVideo = {
      mime: 'video/mp4',
      codecs: 'avc1.42E01E',
      width: 540,
      height: 1200,
      frameCount: 7,
      data: readFileSync(SAMPLE_MP4_PATH).toString('base64'),
    };
  }
  return cachedSampleVideo;
};
export const getDefaultAndroidVideoSample = getDefaultMobileVideoSample;

/** Builds the JSON video envelope produced by mobile B2 (`mp4/h264`) session replay. */
export const buildMobileVideoEnvelopeJson = ({
  sample,
  startTimestamp,
  endTimestamp,
}: {
  sample: MobileVideoSample;
  startTimestamp: number;
  endTimestamp: number;
}): string =>
  JSON.stringify({
    type: MOBILE_REPLAY_VIDEO_EVENT_TYPE,
    timestamp: startTimestamp,
    data: {
      tag: 'video',
      payload: {
        mime: sample.mime,
        codecs: sample.codecs,
        width: sample.width,
        height: sample.height,
        startTimestamp,
        endTimestamp,
        frameCount: sample.frameCount,
        data: sample.data,
      },
    },
  });
export const buildAndroidVideoEnvelopeJson = buildMobileVideoEnvelopeJson;

/**
 * Splits `text` into chunks whose UTF-8 byte length does not exceed `maxChunkBytes`, matching
 * Android's `Utf8Chunker.split` (never breaking inside a multi-byte character or surrogate pair).
 */
export const splitUtf8Chunks = (text: string, maxChunkBytes: number): string[] => {
  if (maxChunkBytes <= 0) {
    throw new Error('maxChunkBytes must be positive');
  }
  if (Buffer.byteLength(text, 'utf8') <= maxChunkBytes) {
    return [text];
  }
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, 'utf8');
    if (currentBytes > 0 && currentBytes + charBytes > maxChunkBytes) {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
};

const randomUuidV4 = (random: () => number): string =>
  [
    randomHex(random, 8),
    randomHex(random, 4),
    `4${randomHex(random, 3)}`,
    `${pick(random, ['8', '9', 'a', 'b'])}${randomHex(random, 3)}`,
    randomHex(random, 12),
  ].join('-');

const screenAt = (
  screens: readonly MobileReplayScreenChange[],
  timestamp: number
): string | undefined => {
  let active: string | undefined;
  for (const screen of screens) {
    if (screen.timestamp <= timestamp) {
      active = screen.name;
    } else {
      break;
    }
  }
  return active;
};

/**
 * Generates mobile B2 (`mp4/h264`) session replay OTel log records for one Android, iOS, or
 * React Native session: one `elastic.replay.start` record followed by sequential
 * `elastic.replay.event` MP4 clips written to `logs-rum.replay.otel-default`.
 */
export const replayMobileSession = ({
  client,
  start,
  end,
  trigger,
  random,
  screens = [],
  segmentDurationMs = DEFAULT_MOBILE_SEGMENT_DURATION_MS,
  maxChunkBytes = DEFAULT_MOBILE_MAX_CHUNK_BYTES,
  sampleVideo = getDefaultMobileVideoSample(),
  segmentId = randomUuidV4(random),
}: EdotMobileReplayOptions): EdotLog[] => {
  if (end <= start) {
    return [];
  }
  const sortedScreens = [...screens].sort((a, b) => a.timestamp - b.timestamp);
  const observedAt = (time: number) =>
    Math.min(time + Math.floor(between(random, 100, 1_000)), end + 1_000);

  const records: EdotLog[] = [
    client
      .replayStart({
        segmentId,
        trigger,
        format: MOBILE_REPLAY_FORMAT_MP4_H264,
        screenName: screenAt(sortedScreens, start),
      })
      .observedAt(observedAt(start))
      .timestamp(start),
  ];

  let sequence = 0;
  for (let clipStart = start; clipStart < end; clipStart += segmentDurationMs) {
    const clipEnd = Math.min(clipStart + segmentDurationMs, end);
    const screenName = screenAt(sortedScreens, clipEnd);
    const json = buildMobileVideoEnvelopeJson({
      sample: sampleVideo,
      startTimestamp: clipStart,
      endTimestamp: clipEnd,
    });
    const chunks = splitUtf8Chunks(json, maxChunkBytes);
    const isSplit = chunks.length > 1;
    const observed = observedAt(clipEnd);

    chunks.forEach((chunkBody, chunkIndex) => {
      records.push(
        client
          .replayEvent({
            segmentId,
            sequence,
            eventType: MOBILE_REPLAY_VIDEO_EVENT_TYPE,
            format: MOBILE_REPLAY_FORMAT_MP4_H264,
            body: chunkBody,
            screenName,
            chunk: isSplit ? { index: chunkIndex, count: chunks.length } : undefined,
          })
          .observedAt(observed)
          .timestamp(clipStart)
      );
    });
    sequence += 1;
  }

  return records;
};
export const replayAndroidSession = replayMobileSession;
