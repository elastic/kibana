/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VideoReplayPayload } from '../model/video_events';
import { T0, videoSegmentEvent } from '../test_helpers/replay_events';
import { createVideoSessionFactory } from './video_replayer_session';

describe('createVideoSessionFactory', () => {
  let createBlobUrl: jest.Mock<string | undefined, [VideoReplayPayload]>;
  let revokeBlobUrl: jest.Mock<void, [string]>;
  let urlCounter: number;

  beforeEach(() => {
    urlCounter = 0;
    createBlobUrl = jest.fn<string | undefined, [VideoReplayPayload]>(
      () => `blob:test-video-${++urlCounter}`
    );
    revokeBlobUrl = jest.fn();
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const setup = (
    initialEvents = [videoSegmentEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 })]
  ) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const onFinish = jest.fn();
    const onViewportChange = jest.fn();
    const session = createVideoSessionFactory({ createBlobUrl, revokeBlobUrl })({
      root,
      initialEvents,
      speed: 1,
      callbacks: { onFinish, onViewportChange },
    });
    const video = root.querySelector('video')!;
    return { root, video, session, onFinish, onViewportChange };
  };

  it('mounts a muted inline video element and reports portrait viewport dimensions', () => {
    const { video, session, onViewportChange } = setup([
      videoSegmentEvent({
        startTimestamp: T0,
        endTimestamp: T0 + 15_000,
        width: 540,
        height: 1200,
      }),
    ]);

    expect(video).toBeInstanceOf(HTMLVideoElement);
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(onViewportChange).toHaveBeenCalledWith({ width: 540, height: 1200 });
    expect(session.getDurationMs()).toBe(15_000);

    session.destroy();
  });

  it('plays across sequential segments, updates viewport on rotation, and fires onFinish at the end', () => {
    const portrait = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      width: 540,
      height: 1200,
    });
    const landscape = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      width: 1200,
      height: 540,
    });
    const { video, session, onFinish, onViewportChange } = setup([portrait, landscape]);

    session.play(0);
    expect(video.src).toBe('blob:test-video-1');
    expect(onViewportChange).toHaveBeenLastCalledWith({ width: 540, height: 1200 });

    // Segment 0 finishes -> seamlessly advances to segment 1 (landscape).
    video.dispatchEvent(new Event('ended'));
    expect(video.src).toBe('blob:test-video-2');
    expect(onViewportChange).toHaveBeenLastCalledWith({ width: 1200, height: 540 });
    expect(onFinish).not.toHaveBeenCalled();

    // Segment 1 finishes -> recording ends.
    video.dispatchEvent(new Event('ended'));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(session.getCurrentOffsetMs()).toBe(30_000);

    session.destroy();
  });

  it('scrubs across segments, updates playback speed, and revokes blob URLs on destroy', () => {
    const seg0 = videoSegmentEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000 });
    const seg1 = videoSegmentEvent({ startTimestamp: T0 + 15_000, endTimestamp: T0 + 30_000 });
    const { root, video, session } = setup([seg0]);

    session.append([seg1]);
    expect(session.getDurationMs()).toBe(30_000);

    session.setSpeed(2);
    expect(video.playbackRate).toBe(2);

    session.pause(20_000);
    expect(video.src).toBe('blob:test-video-1');
    expect(video.currentTime).toBe(5);
    expect(session.getCurrentOffsetMs()).toBe(20_000);

    session.pause(4_000);
    expect(video.src).toBe('blob:test-video-2');
    expect(video.currentTime).toBe(4);
    expect(session.getCurrentOffsetMs()).toBe(4_000);

    session.destroy();
    expect(root.querySelector('video')).toBeNull();
    expect(session.getWrapper()).toBeUndefined();
    expect(revokeBlobUrl).toHaveBeenCalledTimes(2);
    expect(revokeBlobUrl).toHaveBeenCalledWith('blob:test-video-1');
    expect(revokeBlobUrl).toHaveBeenCalledWith('blob:test-video-2');
  });
});
