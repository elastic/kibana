/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isVideoReplayEvent, type VideoReplayEvent } from '../model/video_events';
import { T0, videoSegmentEvent } from '../test_helpers/replay_events';
import {
  buildVideoSegments,
  resolveVideoPosition,
  videoTimelineDurationMs,
} from './video_timeline';

const toVideoEvent = (opts: Parameters<typeof videoSegmentEvent>[0]): VideoReplayEvent => {
  const event = videoSegmentEvent(opts);
  if (!isVideoReplayEvent(event)) {
    throw new Error('Expected video replay event');
  }
  return event;
};

describe('video_timeline', () => {
  it('orders segments by startTimestamp and computes total duration', () => {
    const second = toVideoEvent({ startTimestamp: T0 + 15_000, endTimestamp: T0 + 30_000 });
    const first = toVideoEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 });

    const segments = buildVideoSegments([second, first]);

    expect(segments.map((s) => [s.startOffsetMs, s.endOffsetMs])).toEqual([
      [0, 15_000],
      [15_000, 30_000],
    ]);
    expect(videoTimelineDurationMs(segments)).toBe(30_000);
  });

  it('resolves offsets inside segments, across gaps, and clamped at bounds', () => {
    const segments = buildVideoSegments([
      toVideoEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 }),
      toVideoEvent({ startTimestamp: T0 + 25_000, endTimestamp: T0 + 40_000 }),
    ]);

    expect(resolveVideoPosition(segments, -500)).toMatchObject({
      kind: 'segment',
      segment: { index: 0 },
      localOffsetMs: 0,
      offsetMs: 0,
    });
    expect(resolveVideoPosition(segments, 7_500)).toMatchObject({
      kind: 'segment',
      segment: { index: 0 },
      localOffsetMs: 7_500,
      offsetMs: 7_500,
    });
    expect(resolveVideoPosition(segments, 20_000)).toMatchObject({
      kind: 'gap',
      displaySegment: { index: 0 },
      displayLocalOffsetMs: 15_000,
      nextSegment: { index: 1 },
      offsetMs: 20_000,
    });
    expect(resolveVideoPosition(segments, 32_000)).toMatchObject({
      kind: 'segment',
      segment: { index: 1 },
      localOffsetMs: 7_000,
      offsetMs: 32_000,
    });
    expect(resolveVideoPosition(segments, 99_000)).toMatchObject({
      kind: 'segment',
      segment: { index: 1 },
      localOffsetMs: 15_000,
      offsetMs: 40_000,
    });
  });

  it('resolves an internal shared boundary between contiguous segments to the following segment', () => {
    const segments = buildVideoSegments([
      toVideoEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 }),
      toVideoEvent({ startTimestamp: T0 + 15_000, endTimestamp: T0 + 30_000 }),
    ]);

    expect(resolveVideoPosition(segments, 14_999)).toMatchObject({
      kind: 'segment',
      segment: { index: 0 },
      localOffsetMs: 14_999,
      offsetMs: 14_999,
    });
    expect(resolveVideoPosition(segments, 15_000)).toMatchObject({
      kind: 'segment',
      segment: { index: 1 },
      localOffsetMs: 0,
      offsetMs: 15_000,
    });
    expect(resolveVideoPosition(segments, 30_000)).toMatchObject({
      kind: 'segment',
      segment: { index: 1 },
      localOffsetMs: 15_000,
      offsetMs: 30_000,
    });
  });
});
