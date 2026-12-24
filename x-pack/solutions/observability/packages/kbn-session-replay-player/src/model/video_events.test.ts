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
  T0,
  toReplayEvent,
  videoSegmentEvent,
} from '../test_helpers/replay_events';
import { isSafeSameOriginVideoUrl, isVideoRecording, isVideoReplayEvent } from './video_events';

describe('isVideoReplayEvent', () => {
  it('recognizes a valid Android B2 mp4/h264 video segment event with a same-origin URL', () => {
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
    ['empty url', { url: '' }],
    ['blob url', { url: 'blob:https://kibana.example/abc' }],
    ['data url', { url: 'data:video/mp4;base64,AAAA' }],
    ['remote https url', { url: 'https://evil.example/video.mp4' }],
    ['protocol-relative url', { url: '//evil.example/video.mp4' }],
    ['backslash-relative url', { url: '/\\evil.example/video.mp4' }],
    ['control character in url', { url: '/internal/video\r\n' }],
  ])('rejects malformed video payload: %s', (_label, overrides) => {
    const event = videoSegmentEvent({ startTimestamp: T0, ...overrides });

    expect(isVideoReplayEvent(event)).toBe(false);
  });
});

describe('isSafeSameOriginVideoUrl', () => {
  it('accepts same-origin paths including space/basePath prefixes and query params', () => {
    expect(
      isSafeSameOriginVideoUrl(
        '/internal/digital_experience/applications/app/sessions/s1/replay/video/seg-1/0'
      )
    ).toBe(true);
    expect(
      isSafeSameOriginVideoUrl(
        '/kbn/s/obs/internal/digital_experience/applications/app/sessions/s1/replay/video/seg-1/0?cluster=eu-west'
      )
    ).toBe(true);
  });

  it('rejects non-strings, root slash alone, and non-same-origin URLs', () => {
    expect(isSafeSameOriginVideoUrl(undefined)).toBe(false);
    expect(isSafeSameOriginVideoUrl('/')).toBe(false);
    expect(isSafeSameOriginVideoUrl('relative/video.mp4')).toBe(false);
    expect(isSafeSameOriginVideoUrl(`${'java'}script:alert(1)`)).toBe(false);
  });
});
