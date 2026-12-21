/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createVideoBlobUrl,
  isVideoReplayEvent,
  revokeVideoBlobUrl,
  type VideoReplayEvent,
} from '../model/video_events';
import type { ReplayerSession, ReplayerSessionFactory } from '../rrweb/types';
import { STAGE_ARIA_LABEL } from '../translations';
import {
  buildVideoSegments,
  resolveVideoPosition,
  videoTimelineDurationMs,
  type VideoSegment,
} from './video_timeline';

/** Gaps shorter than this transition straight into the next clip without holding on a gap timer. */
const CONTIGUOUS_GAP_MS = 250;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const isBenignPlayError = (error: unknown): boolean => {
  const name =
    error instanceof Error || (typeof error === 'object' && error !== null && 'name' in error)
      ? String((error as { name?: unknown }).name)
      : '';
  // AbortError occurs on rapid seeks/pauses; NotAllowedError is browser autoplay blocking.
  return name === 'AbortError' || name === 'NotAllowedError';
};

export interface VideoSessionFactoryOptions {
  createBlobUrl?: typeof createVideoBlobUrl;
  revokeBlobUrl?: (url: string) => void;
}

/**
 * Creates a `ReplayerSessionFactory` that plays back multi-segment MP4/H.264 recordings (Android
 * B2) inside the same stage and control surface used by rrweb recordings.
 */
export const createVideoSessionFactory = (
  options: VideoSessionFactoryOptions = {}
): ReplayerSessionFactory => {
  const createBlobUrl = options.createBlobUrl ?? createVideoBlobUrl;
  const revokeBlobUrl = options.revokeBlobUrl ?? revokeVideoBlobUrl;
  return ({ root, initialEvents, speed: initialSpeed, callbacks }): ReplayerSession => {
    const doc = root.ownerDocument;
    const wrapper = doc.createElement('div');
    wrapper.style.width = '100%';
    wrapper.style.height = '100%';
    wrapper.style.background = '#000';
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.justifyContent = 'center';

    const video = doc.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = false;
    video.setAttribute('aria-label', STAGE_ARIA_LABEL);
    video.style.width = '100%';
    video.style.height = '100%';
    video.style.objectFit = 'contain';
    video.style.display = 'block';
    video.style.pointerEvents = 'none';

    wrapper.appendChild(video);
    root.appendChild(wrapper);

    const blobUrls = new Map<VideoReplayEvent, string>();
    const videoEvents: VideoReplayEvent[] = initialEvents.filter(isVideoReplayEvent);
    let segments: VideoSegment[] = buildVideoSegments(videoEvents);
    let activeSegment: VideoSegment | undefined;
    let lastViewport: { width: number; height: number } | undefined;
    let speed = initialSpeed;
    let playing = false;
    let finished = false;
    let destroyed = false;
    let lastOffsetMs = 0;
    let pendingSeekSec: number | undefined;
    let pendingTargetOffset: { offsetMs: number; shouldPlay: boolean } | undefined;

    let gapState:
      | {
          baseOffsetMs: number;
          wallStartMs: number;
          nextSegment: VideoSegment;
          rafId?: number;
        }
      | undefined;

    const stopGapTimer = () => {
      if (gapState?.rafId !== undefined) {
        cancelAnimationFrame(gapState.rafId);
      }
      gapState = undefined;
    };

    const reportError = (error: Error) => {
      if (destroyed) {
        return;
      }
      playing = false;
      pendingSeekSec = undefined;
      pendingTargetOffset = undefined;
      stopGapTimer();
      video.pause();
      callbacks.onError?.(error);
    };

    const getBlobUrl = (segment: VideoSegment): string | undefined => {
      const existing = blobUrls.get(segment.event);
      if (existing) {
        return existing;
      }
      const created = createBlobUrl(segment.event.data.payload);
      if (created) {
        blobUrls.set(segment.event, created);
      }
      return created;
    };

    const notifyViewport = (segment: VideoSegment) => {
      if (lastViewport?.width === segment.width && lastViewport?.height === segment.height) {
        return;
      }
      lastViewport = { width: segment.width, height: segment.height };
      callbacks.onViewportChange({ width: segment.width, height: segment.height });
    };

    const applySeek = (localOffsetMs: number) => {
      const rawSec = Math.max(0, localOffsetMs / 1000);
      const boundedSec =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(rawSec, video.duration)
          : rawSec;
      // Keep pendingSeekSec until metadata is available so browsers that ignore early currentTime
      // writes seek to the exact frame once the MP4 header loads.
      pendingSeekSec = video.readyState >= 1 ? undefined : boundedSec;
      try {
        video.currentTime = boundedSec;
      } catch {
        pendingSeekSec = boundedSec;
      }
    };

    const loadSegment = (segment: VideoSegment, localOffsetMs: number): boolean => {
      notifyViewport(segment);
      if (activeSegment?.event !== segment.event) {
        const url = getBlobUrl(segment);
        if (!url) {
          activeSegment = undefined;
          video.removeAttribute('src');
          if (typeof video.load === 'function') {
            video.load();
          }
          reportError(new Error('Failed to decode session replay video segment'));
          return false;
        }
        activeSegment = segment;
        video.src = url;
        if (typeof video.load === 'function') {
          video.load();
        }
      } else {
        // Refresh metadata reference after append() rebuilds segments with updated offsets/indices.
        activeSegment = segment;
      }
      video.playbackRate = speed;
      applySeek(localOffsetMs);
      return true;
    };

    const startPlayback = () => {
      video.playbackRate = speed;
      if (typeof video.play === 'function') {
        void Promise.resolve(video.play()).catch((error: unknown) => {
          if (destroyed || isBenignPlayError(error)) {
            return;
          }
          reportError(
            error instanceof Error ? error : new Error(`Video playback failed: ${String(error)}`)
          );
        });
      }
    };

    const computeGapOffsetMs = (): number => {
      if (!gapState) {
        return lastOffsetMs;
      }
      if (!playing) {
        return gapState.baseOffsetMs;
      }
      const elapsedMs = (performance.now() - gapState.wallStartMs) * speed;
      return Math.min(gapState.baseOffsetMs + elapsedMs, gapState.nextSegment.startOffsetMs);
    };

    const startGapTimer = (fromOffsetMs: number, nextSegment: VideoSegment) => {
      stopGapTimer();
      video.pause();
      gapState = {
        baseOffsetMs: fromOffsetMs,
        wallStartMs: performance.now(),
        nextSegment,
      };
      const step = () => {
        if (destroyed || !playing || !gapState) {
          return;
        }
        const current = computeGapOffsetMs();
        lastOffsetMs = current;
        if (current >= gapState.nextSegment.startOffsetMs) {
          const target = gapState.nextSegment;
          stopGapTimer();
          if (loadSegment(target, 0)) {
            startPlayback();
          }
          return;
        }
        gapState.rafId = requestAnimationFrame(step);
      };
      gapState.rafId = requestAnimationFrame(step);
    };

    const positionAt = (offsetMs: number, shouldPlay: boolean) => {
      stopGapTimer();
      finished = false;
      const loadedDuration = videoTimelineDurationMs(segments);
      if (Number.isFinite(offsetMs) && offsetMs > loadedDuration) {
        pendingTargetOffset = { offsetMs, shouldPlay };
      } else {
        pendingTargetOffset = undefined;
      }
      const position = resolveVideoPosition(segments, offsetMs);
      if (!position) {
        playing = false;
        lastOffsetMs = 0;
        return;
      }
      lastOffsetMs = position.offsetMs;
      if (position.kind === 'gap') {
        if (!loadSegment(position.displaySegment, position.displayLocalOffsetMs)) {
          return;
        }
        playing = shouldPlay;
        if (shouldPlay) {
          startGapTimer(position.offsetMs, position.nextSegment);
        } else {
          video.pause();
          gapState = {
            baseOffsetMs: position.offsetMs,
            wallStartMs: performance.now(),
            nextSegment: position.nextSegment,
          };
        }
        return;
      }

      if (!loadSegment(position.segment, position.localOffsetMs)) {
        return;
      }
      playing = shouldPlay;
      if (shouldPlay) {
        startPlayback();
      } else {
        video.pause();
      }
    };

    const handleLoadedMetadata = () => {
      if (destroyed) {
        return;
      }
      video.playbackRate = speed;
      if (pendingSeekSec !== undefined) {
        const targetSec =
          Number.isFinite(video.duration) && video.duration > 0
            ? Math.min(pendingSeekSec, video.duration)
            : pendingSeekSec;
        pendingSeekSec = undefined;
        try {
          video.currentTime = targetSec;
        } catch {
          // Ignore seek errors on detached media elements.
        }
      }
      if (playing && !gapState) {
        startPlayback();
      }
    };

    const handleEnded = () => {
      if (destroyed || !playing || !activeSegment) {
        return;
      }
      const currentIndex = segments.findIndex((segment) => segment.event === activeSegment?.event);
      const nextSegment = currentIndex >= 0 ? segments[currentIndex + 1] : undefined;
      if (!nextSegment) {
        playing = false;
        finished = true;
        pendingSeekSec = undefined;
        lastOffsetMs = videoTimelineDurationMs(segments);
        callbacks.onFinish();
        return;
      }
      const gapMs = nextSegment.startOffsetMs - activeSegment.endOffsetMs;
      if (gapMs > CONTIGUOUS_GAP_MS) {
        lastOffsetMs = activeSegment.endOffsetMs;
        startGapTimer(activeSegment.endOffsetMs, nextSegment);
        return;
      }
      lastOffsetMs = nextSegment.startOffsetMs;
      if (loadSegment(nextSegment, 0)) {
        startPlayback();
      }
    };

    const handleError = () => {
      if (destroyed || !video.getAttribute('src')) {
        return;
      }
      const code = video.error?.code;
      const detail = video.error?.message;
      const reason =
        detail || (code !== undefined ? `MediaError code ${code}` : 'unknown media error');
      reportError(new Error(`Failed to play session replay video (${reason})`));
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);

    if (segments.length > 0) {
      notifyViewport(segments[0]);
    }

    return {
      append: (events) => {
        if (destroyed) {
          return;
        }
        const nextVideoEvents = events.filter(isVideoReplayEvent);
        if (nextVideoEvents.length === 0) {
          return;
        }
        const previousDuration = videoTimelineDurationMs(segments);
        videoEvents.push(...nextVideoEvents);
        segments = buildVideoSegments(videoEvents);
        const nextDuration = videoTimelineDurationMs(segments);
        if (pendingTargetOffset !== undefined && nextDuration > previousDuration) {
          const target = pendingTargetOffset;
          if (nextDuration >= target.offsetMs) {
            pendingTargetOffset = undefined;
          }
          positionAt(target.offsetMs, target.shouldPlay);
          return;
        }
        if (activeSegment) {
          activeSegment = segments.find((segment) => segment.event === activeSegment?.event);
        } else if (segments.length > 0) {
          notifyViewport(segments[0]);
        }
        if (gapState) {
          const refreshedNext = segments.find(
            (segment) => segment.event === gapState?.nextSegment.event
          );
          if (refreshedNext) {
            gapState.nextSegment = refreshedNext;
          }
        }
      },

      play: (offsetMs) => {
        if (destroyed) {
          return;
        }
        positionAt(offsetMs, true);
      },

      pause: (offsetMs) => {
        if (destroyed) {
          return;
        }
        positionAt(offsetMs, false);
      },

      setSpeed: (nextSpeed) => {
        if (destroyed || !(nextSpeed > 0)) {
          return;
        }
        if (gapState && playing) {
          gapState.baseOffsetMs = computeGapOffsetMs();
          gapState.wallStartMs = performance.now();
        }
        speed = nextSpeed;
        video.playbackRate = nextSpeed;
      },

      getCurrentOffsetMs: () => {
        if (destroyed || finished) {
          return lastOffsetMs;
        }
        if (gapState) {
          lastOffsetMs = computeGapOffsetMs();
          return lastOffsetMs;
        }
        if (!activeSegment) {
          return lastOffsetMs;
        }
        const localMs =
          pendingSeekSec !== undefined ? pendingSeekSec * 1000 : (video.currentTime || 0) * 1000;
        const offset = clamp(
          activeSegment.startOffsetMs + localMs,
          activeSegment.startOffsetMs,
          activeSegment.endOffsetMs
        );
        lastOffsetMs = offset;
        return offset;
      },

      getDurationMs: () => videoTimelineDurationMs(segments),

      getWrapper: () => (destroyed ? undefined : wrapper),

      destroy: () => {
        if (destroyed) {
          return;
        }
        destroyed = true;
        playing = false;
        pendingTargetOffset = undefined;
        stopGapTimer();
        video.removeEventListener('loadedmetadata', handleLoadedMetadata);
        video.removeEventListener('ended', handleEnded);
        video.removeEventListener('error', handleError);
        video.pause();
        video.removeAttribute('src');
        if (typeof video.load === 'function') {
          video.load();
        }
        wrapper.remove();
        for (const url of blobUrls.values()) {
          revokeBlobUrl(url);
        }
        blobUrls.clear();
      },
    };
  };
};
