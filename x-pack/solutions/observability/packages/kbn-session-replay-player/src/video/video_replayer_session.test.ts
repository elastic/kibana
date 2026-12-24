/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { T0, videoSegmentEvent } from '../test_helpers/replay_events';
import { createVideoSessionFactory } from './video_replayer_session';

const SEG0_URL = '/internal/digital_experience/applications/app/sessions/s1/replay/video/seg-0/0';
const SEG1_URL = '/internal/digital_experience/applications/app/sessions/s1/replay/video/seg-0/1';

describe('createVideoSessionFactory', () => {
  beforeEach(() => {
    jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const setup = (
    initialEvents = [
      videoSegmentEvent({ startTimestamp: T0, endTimestamp: T0 + 15_000, url: SEG0_URL }),
    ]
  ) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const onFinish = jest.fn();
    const onViewportChange = jest.fn();
    const onError = jest.fn();
    const session = createVideoSessionFactory()({
      root,
      initialEvents,
      speed: 1,
      callbacks: { onFinish, onViewportChange, onError },
    });
    const video = root.querySelector('video')!;
    return { root, video, session, onFinish, onViewportChange, onError };
  };

  it('mounts a muted inline video element and reports portrait viewport dimensions', () => {
    const { video, session, onViewportChange } = setup([
      videoSegmentEvent({
        startTimestamp: T0,
        endTimestamp: T0 + 15_000,
        width: 540,
        height: 1200,
        url: SEG0_URL,
      }),
    ]);

    expect(video).toBeInstanceOf(HTMLVideoElement);
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(onViewportChange).toHaveBeenCalledWith({ width: 540, height: 1200 });
    expect(session.getDurationMs()).toBe(15_000);

    session.destroy();
  });

  it('plays across sequential segments using same-origin URLs, updates viewport on rotation, and fires onFinish at the end', () => {
    const portrait = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      width: 540,
      height: 1200,
      url: SEG0_URL,
    });
    const landscape = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      width: 1200,
      height: 540,
      url: SEG1_URL,
    });
    const { video, session, onFinish, onViewportChange } = setup([portrait, landscape]);

    session.play(0);
    expect(video.getAttribute('src')).toBe(SEG0_URL);
    expect(onViewportChange).toHaveBeenLastCalledWith({ width: 540, height: 1200 });

    // Segment 0 finishes -> seamlessly advances to segment 1 (landscape).
    video.dispatchEvent(new Event('ended'));
    expect(video.getAttribute('src')).toBe(SEG1_URL);
    expect(onViewportChange).toHaveBeenLastCalledWith({ width: 1200, height: 540 });
    expect(onFinish).not.toHaveBeenCalled();

    // Segment 1 finishes -> recording ends.
    video.dispatchEvent(new Event('ended'));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(session.getCurrentOffsetMs()).toBe(30_000);

    session.destroy();
  });

  it('scrubs across segments, updates playback speed, and detaches video on destroy', () => {
    const seg0 = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      url: SEG0_URL,
    });
    const seg1 = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      url: SEG1_URL,
    });
    const { root, video, session } = setup([seg0]);

    session.append([seg1]);
    expect(session.getDurationMs()).toBe(30_000);

    session.setSpeed(2);
    expect(video.playbackRate).toBe(2);

    session.pause(20_000);
    expect(video.getAttribute('src')).toBe(SEG1_URL);
    expect(video.currentTime).toBe(5);
    expect(session.getCurrentOffsetMs()).toBe(20_000);

    session.pause(4_000);
    expect(video.getAttribute('src')).toBe(SEG0_URL);
    expect(video.currentTime).toBe(4);
    expect(session.getCurrentOffsetMs()).toBe(4_000);

    session.destroy();
    expect(root.querySelector('video')).toBeNull();
    expect(session.getWrapper()).toBeUndefined();
    expect(video.getAttribute('src')).toBeNull();
  });

  it('seeks to the following clip at local time 0 when playing from an internal shared boundary', () => {
    const seg0 = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      url: SEG0_URL,
    });
    const seg1 = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      url: SEG1_URL,
    });
    const { video, session } = setup([seg0, seg1]);

    session.play(15_000);
    expect(video.getAttribute('src')).toBe(SEG1_URL);
    expect(video.currentTime).toBe(0);
    expect(session.getCurrentOffsetMs()).toBe(15_000);

    session.pause(0);
    expect(video.getAttribute('src')).toBe(SEG0_URL);
    expect(video.currentTime).toBe(0);

    session.destroy();
  });

  it('applies a clamped initial seek once later segments arrive, unless cleared by a user seek', () => {
    const seg0 = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      url: SEG0_URL,
    });
    const seg1 = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      url: SEG1_URL,
    });
    const { video, session } = setup([seg0]);

    session.pause(25_000);
    expect(session.getCurrentOffsetMs()).toBe(15_000);
    expect(video.getAttribute('src')).toBe(SEG0_URL);

    session.append([seg1]);
    expect(video.getAttribute('src')).toBe(SEG1_URL);
    expect(video.currentTime).toBe(10);
    expect(session.getCurrentOffsetMs()).toBe(25_000);
    session.destroy();

    // An explicit seek within the loaded prefix cancels the pending target offset.
    const second = setup([seg0]);
    second.session.pause(25_000);
    second.session.pause(4_000);
    second.session.append([seg1]);
    expect(second.session.getCurrentOffsetMs()).toBe(4_000);
    second.session.destroy();
  });

  it('surfaces an error and detaches stale footage if a segment URL becomes unsafe', () => {
    const seg0 = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      url: SEG0_URL,
    });
    const seg1 = videoSegmentEvent({
      startTimestamp: T0 + 15_000,
      endTimestamp: T0 + 30_000,
      url: SEG1_URL,
    });
    const { video, session, onError } = setup([seg0, seg1]);
    session.play(0);
    expect(video.getAttribute('src')).toBe(SEG0_URL);
    expect(onError).not.toHaveBeenCalled();

    // Mutate the URL to an unsafe scheme to verify defensive same-origin enforcement at load time.
    (seg1 as unknown as { data: { payload: { url: string } } }).data.payload.url =
      'https://evil.example/clip.mp4';
    video.dispatchEvent(new Event('ended'));
    expect(video.getAttribute('src')).toBeNull();
    expect(onError).toHaveBeenCalledWith(expect.any(Error));

    session.destroy();
  });

  it('surfaces video element errors and non-AbortError play rejections while ignoring benign play errors', async () => {
    const seg0 = videoSegmentEvent({
      startTimestamp: T0,
      endTimestamp: T0 + 15_000,
      url: SEG0_URL,
    });
    const { video, session, onError } = setup([seg0]);

    session.pause(0);
    video.dispatchEvent(new Event('error'));
    expect(onError).toHaveBeenCalledTimes(1);

    // AbortError and NotAllowedError from video.play() are ignored.
    const abortErr = Object.assign(new Error('interrupted'), { name: 'AbortError' });
    const autoplayErr = Object.assign(new Error('autoplay blocked'), { name: 'NotAllowedError' });
    const decodeErr = Object.assign(new Error('codec unsupported'), { name: 'NotSupportedError' });
    const playSpy = jest.spyOn(HTMLMediaElement.prototype, 'play');

    playSpy.mockRejectedValueOnce(abortErr);
    session.play(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledTimes(1);

    playSpy.mockRejectedValueOnce(autoplayErr);
    session.play(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledTimes(1);

    playSpy.mockRejectedValueOnce(decodeErr);
    session.play(0);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith(decodeErr);

    session.destroy();
  });
});
