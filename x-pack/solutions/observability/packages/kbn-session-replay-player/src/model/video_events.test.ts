/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  clickEvent,
  fullSnapshotEvent,
  metaEvent,
  SAMPLE_VIDEO_BASE64,
  T0,
  toReplayEvent,
  videoSegmentEvent,
} from '../test_helpers/replay_events';
import { decodeBase64ToBytes, isVideoRecording, isVideoReplayEvent } from './video_events';

describe('isVideoReplayEvent', () => {
  it('recognizes a valid Android B2 mp4/h264 video segment event', () => {
    const event = videoSegmentEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 });

    expect(isVideoReplayEvent(event)).toBe(true);
    expect(isVideoRecording([event])).toBe(true);
  });

  it('rejects rrweb events and non-video custom events', () => {
    expect(isVideoReplayEvent(metaEvent(T0))).toBe(false);
    expect(isVideoReplayEvent(fullSnapshotEvent(T0))).toBe(false);
    expect(isVideoReplayEvent(clickEvent(T0))).toBe(false);
    expect(
      isVideoReplayEvent(
        toReplayEvent({ type: 5, timestamp: T0, data: { tag: 'other', payload: {} } })
      )
    ).toBe(false);
    expect(isVideoRecording([metaEvent(T0), fullSnapshotEvent(T0 + 1)])).toBe(false);
  });

  it.each([
    ['unsupported mime', { mime: 'text/html' }],
    ['non-positive width', { width: 0 }],
    ['non-positive height', { height: -10 }],
    ['end before start', { startTimestamp: T0 + 100, endTimestamp: T0 }],
    ['empty data', { data: '' }],
  ])('rejects malformed video payload: %s', (_label, overrides) => {
    const event = videoSegmentEvent({ startTimestamp: T0, ...overrides });

    expect(isVideoReplayEvent(event)).toBe(false);
  });
});

describe('decodeBase64ToBytes', () => {
  it('decodes base64 MP4 header bytes', () => {
    const bytes = decodeBase64ToBytes(SAMPLE_VIDEO_BASE64);

    expect(bytes).toBeDefined();
    // Bytes 4..7 of an ISO BMFF MP4 file are ASCII "ftyp".
    expect(String.fromCharCode(...bytes!.slice(4, 8))).toBe('ftyp');
  });

  it('returns undefined on invalid base64', () => {
    expect(decodeBase64ToBytes('%%%not-valid-base64%%%')).toBeUndefined();
    expect(decodeBase64ToBytes('   ')).toBeUndefined();
  });
});
