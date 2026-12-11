/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { css } from '@emotion/react';
import { EuiProgress } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { useStableCallback } from '@kbn/react-hooks';
import { DEFAULT_PLAYBACK_SPEED, DEFAULT_REWIND_MS } from './components/playback_speeds';
import { noticeForPhase, promptForPhase } from './components/phase_prompts';
import { PlayerControlsBar } from './components/player_controls_bar';
import { PlaybackFeedback } from './components/playback_feedback';
import type { PlaybackFeedbackKind } from './components/playback_feedback';
import { AnnotationCaption } from './components/annotation_caption';
import { PlayerStage } from './components/player_stage';
import { LoadingNoticeCallout, StatePrompt } from './components/state_prompt';
import type { StagePrompt } from './components/state_prompt';
import { useFullscreen } from './components/use_fullscreen';
import { usePlayingClock } from './components/use_playing_clock';
import { useReplayEvents } from './loading/use_replay_events';
import { deriveAnnotationMarkers } from './model/annotations';
import { withDefaultMarkerStyles } from './model/marker_default_styles';
import { skipIdleTargetMs } from './model/skip_idle';
import type { Size } from './model/stage_fit';
import { deriveTimelineView } from './model/timeline_view';
import { useReplayerSession } from './rrweb/use_replayer_session';
import type { LoadSessionFactory } from './rrweb/use_replayer_session';
import type { ReplayerSession, ReplayerSessionCallbacks } from './rrweb/types';
import { PLAYER_ARIA_LABEL, STAGE_ARIA_LABEL } from './translations';
import type {
  ReplayEvent,
  ReplayMarker,
  SessionReplayPlayerHandle,
  SessionReplayPlayerProps,
} from './types';

/** Seams the tests use to run the player without rrweb or with small thresholds. */
export interface SessionReplayPlayerInternals {
  loadSessionFactory?: LoadSessionFactory;
  sizeThresholdEvents?: number;
}

type SessionReplayPlayerViewProps = SessionReplayPlayerProps & {
  internals?: SessionReplayPlayerInternals;
  /** Starts the player over; offered to the viewer when the renderer could not start. */
  onRestart?: () => void;
};

const styles = {
  layout: ({ euiTheme }: UseEuiTheme) => css`
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    &:fullscreen {
      background: ${euiTheme.colors.backgroundBaseSubdued};
    }
  `,
  border: ({ euiTheme }: UseEuiTheme) => css`
    border: ${euiTheme.border.thin};
    &:fullscreen {
      border: none;
    }
  `,
  /** Clips the content to the corners, so the stage and the controls follow the radius too. */
  rounded: ({ euiTheme }: UseEuiTheme) => css`
    overflow: hidden;
    border-radius: ${euiTheme.border.radius.panel};
    &:fullscreen {
      border-radius: 0;
    }
  `,
  empty: css`
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    justify-content: center;
  `,
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const SessionReplayPlayerView = forwardRef<SessionReplayPlayerHandle, SessionReplayPlayerViewProps>(
  function SessionReplayPlayerView(
    {
      sessionId,
      recording,
      markers,
      markerStyles,
      allowedRemoteOrigins,
      initialOffsetMs,
      rewindMs = DEFAULT_REWIND_MS,
      actions,
      fullscreenTarget,
      hasBorder = false,
      borderRadius = 'none',
      togglePlaybackOnClick = true,
      onTimeUpdate,
      internals,
      onRestart,
      'data-test-subj': dataTestSubj = 'sessionReplayPlayer',
    },
    ref
  ) {
    const layout = useMemoCss(styles);
    const [section, setSection] = useState<HTMLElement | null>(null);
    const fullscreen = useFullscreen(fullscreenTarget ?? section);
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [viewport, setViewport] = useState<Size>();
    const [session, setSession] = useState<ReplayerSession>();
    const [offsetMs, setOffsetMs] = useState(0);
    const lastOffsetRef = useRef(0);
    const [speed, setSpeed] = useState(DEFAULT_PLAYBACK_SPEED);
    const [skipIdle, setSkipIdle] = useState(false);
    const [, setLoadedBatches] = useState(0);
    /** Timeline markers the recorder flagged, collected from the events as they load. */
    const [annotationMarkers, setAnnotationMarkers] = useState<readonly ReplayMarker[]>([]);
    /** The caption the playhead last set, if it is still showing. */
    const [caption, setCaption] = useState<string>();
    const [rendererError, setRendererError] = useState<Error>();
    /** What the last click on the recording did; `id` restarts the feedback for a repeated click. */
    const [feedback, setFeedback] = useState<{ kind: PlaybackFeedbackKind; id: number }>();

    const updateOffset = useCallback((offset: number) => {
      lastOffsetRef.current = offset;
      setOffsetMs(offset);
    }, []);

    const sessionRef = useRef<ReplayerSession>();
    /** Offset the user asked for that has not loaded yet; playback continues there once it has. */
    const bufferedSeekRef = useRef<number>();
    const sinkRef = useRef<{ append: (events: readonly ReplayEvent[]) => void }>();

    const { phase, dispatch, getTimelineIndex, retry, continueLoading } = useReplayEvents({
      sessionId,
      recording,
      allowedRemoteOrigins,
      sizeThresholdEvents: internals?.sizeThresholdEvents,
      onEvents: (events) => {
        sinkRef.current?.append(events);
        const found = deriveAnnotationMarkers(events);
        if (found.length > 0) {
          setAnnotationMarkers((previous) => [...previous, ...found]);
        }
        setLoadedBatches((count) => count + 1);
      },
    });

    const report = useStableCallback(
      (offset: number, reason: Parameters<NonNullable<typeof onTimeUpdate>>[1]) => {
        onTimeUpdate?.(offset, reason);
      }
    );

    const loadedEndMs = useStableCallback((): number | undefined => {
      const index = getTimelineIndex();
      return index && index.size > 0 ? index.durationMs : undefined;
    });

    const isLoadingMore = useStableCallback(
      (): boolean =>
        phase.kind === 'ready' && (phase.loading === 'more' || phase.loading === 'awaitingContinue')
    );

    const onFinish = useStableCallback(() => {
      if (phase.kind !== 'ready') {
        return;
      }
      const loadedEnd = loadedEndMs();
      if (isLoadingMore()) {
        const target = (loadedEnd ?? 0) + 1;
        bufferedSeekRef.current = target;
        dispatch({ type: 'seek', offsetMs: target, loadedEndMs: loadedEnd });
        return;
      }
      const end = loadedEnd ?? 0;
      dispatch({ type: 'finished' });
      updateOffset(end);
      report(end, 'ended');
    });

    const callbacks = useMemo<ReplayerSessionCallbacks>(
      () => ({ onViewportChange: setViewport, onFinish, onCaption: setCaption }),
      [onFinish]
    );

    const { sink } = useReplayerSession({
      sessionId,
      root,
      ready: phase.kind === 'ready',
      speed,
      initialOffsetMs: Math.max(initialOffsetMs ?? 0, 0),
      callbacks,
      loadSessionFactory: internals?.loadSessionFactory,
      onError: setRendererError,
      onSession: (created) => {
        sessionRef.current = created;
        setSession(created);
        if (created) {
          updateOffset(created.getCurrentOffsetMs());
        }
      },
    });
    sinkRef.current = sink;

    const allMarkers = useMemo(
      () => (annotationMarkers.length > 0 ? [...(markers ?? []), ...annotationMarkers] : markers),
      [markers, annotationMarkers]
    );
    const allMarkerStyles = useMemo(() => withDefaultMarkerStyles(markerStyles), [markerStyles]);

    const {
      durationMs,
      startTimestamp,
      loadedEndMs: loadedEnd,
      idleRanges,
      isInactive,
    } = deriveTimelineView({
      index: getTimelineIndex(),
      meta: recording.status === 'available' ? recording.meta : undefined,
      loadingComplete: phase.kind === 'ready' && phase.loading === 'complete',
      offsetMs,
    });

    const play = useStableCallback(() => {
      const activeSession = sessionRef.current;
      if (!activeSession || phase.kind !== 'ready' || phase.playback === 'buffering') {
        return;
      }
      const from = phase.playback === 'ended' ? 0 : activeSession.getCurrentOffsetMs();
      activeSession.play(from);
      updateOffset(from);
      dispatch({ type: 'play' });
    });

    const pause = useStableCallback(() => {
      const activeSession = sessionRef.current;
      if (!activeSession || phase.kind !== 'ready') {
        return;
      }
      bufferedSeekRef.current = undefined;
      const at = activeSession.getCurrentOffsetMs();
      activeSession.pause(at);
      updateOffset(at);
      dispatch({ type: 'pause' });
      report(at, 'paused');
    });

    const toggleFromStage = useStableCallback(() => {
      if (phase.kind !== 'ready' || phase.playback === 'buffering') {
        return;
      }
      const kind: PlaybackFeedbackKind = phase.playback === 'playing' ? 'pause' : 'play';
      if (kind === 'pause') {
        pause();
      } else {
        play();
      }
      setFeedback((previous) => ({ kind, id: (previous?.id ?? 0) + 1 }));
    });
    const clearFeedback = useCallback(() => setFeedback(undefined), []);

    const seek = useStableCallback((target: number) => {
      const activeSession = sessionRef.current;
      if (!activeSession || phase.kind !== 'ready' || !Number.isFinite(target)) {
        return;
      }
      const loadedTo = loadedEndMs();
      const loading = isLoadingMore();
      const total = Math.max(getTimelineIndex()?.durationMs ?? 0, loading ? durationMs : 0);
      const offset = clamp(Math.round(target), 0, loading ? total : (loadedTo ?? 0));
      const beyondLoaded = loadedTo === undefined || offset > loadedTo;
      const wasPlaying = phase.playback === 'playing';

      dispatch({ type: 'seek', offsetMs: offset, loadedEndMs: loadedTo });
      updateOffset(offset);
      report(offset, 'seeked');

      if (beyondLoaded && loading) {
        bufferedSeekRef.current = offset;
        activeSession.pause(activeSession.getCurrentOffsetMs());
        return;
      }
      bufferedSeekRef.current = undefined;
      activeSession.pause(offset);
      if (wasPlaying) {
        activeSession.play(offset);
      }
    });
    /**
     * Retries loading. When playback had stopped at the end of what was loaded because a page
     * failed, it waits for the next page and continues from there, since that is not the end of the
     * recording.
     */
    const retryLoading = useStableCallback(() => {
      const resumeFrom =
        phase.kind === 'ready' && phase.playback === 'ended' && phase.loading === 'failed'
          ? (loadedEndMs() ?? 0) + 1
          : undefined;
      retry();
      if (resumeFrom !== undefined) {
        bufferedSeekRef.current = resumeFrom;
        dispatch({ type: 'seek', offsetMs: resumeFrom, loadedEndMs: loadedEndMs() });
      }
    });

    const restart = useStableCallback(() => {
      seek(0);
      play();
    });

    const rewind = useStableCallback(() => {
      seek((sessionRef.current?.getCurrentOffsetMs() ?? lastOffsetRef.current) - rewindMs);
    });

    // Playback continues at a seek target that had not loaded once it has.
    useEffect(() => {
      const target = bufferedSeekRef.current;
      if (phase.kind !== 'ready' || target === undefined || phase.playback === 'buffering') {
        return;
      }
      bufferedSeekRef.current = undefined;
      const activeSession = sessionRef.current;
      if (!activeSession) {
        return;
      }
      if (phase.playback === 'playing') {
        activeSession.play(target);
      } else {
        activeSession.pause(Math.min(target, loadedEndMs() ?? target));
      }
    }, [phase, loadedEndMs]);

    useEffect(() => {
      session?.setSpeed(speed);
    }, [session, speed]);

    // The frame rrweb creates has no accessible name of its own.
    useEffect(() => {
      session?.getWrapper()?.querySelector('iframe')?.setAttribute('title', STAGE_ARIA_LABEL);
    }, [session]);

    const jumpOverIdle = useStableCallback((offset: number): number => {
      const timeline = getTimelineIndex();
      const activeSession = sessionRef.current;
      if (!timeline || !activeSession) {
        return offset;
      }
      const next = skipIdleTargetMs({
        ranges: timeline.idleRanges(),
        offsetMs: offset,
        durationMs: timeline.durationMs,
        isLoadingComplete: phase.kind === 'ready' && phase.loading === 'complete',
      });
      if (next === undefined) {
        return offset;
      }
      activeSession.play(next);
      return next;
    });

    usePlayingClock(phase.kind === 'ready' && phase.playback === 'playing' && !!session, {
      onFrame: () => {
        const activeSession = sessionRef.current;
        if (activeSession && skipIdle) {
          jumpOverIdle(activeSession.getCurrentOffsetMs());
        }
      },
      onStateTick: () => {
        const activeSession = sessionRef.current;
        if (activeSession) {
          updateOffset(activeSession.getCurrentOffsetMs());
        }
      },
      onReportTick: () => {
        const activeSession = sessionRef.current;
        if (activeSession) {
          report(activeSession.getCurrentOffsetMs(), 'playing');
        }
      },
    });

    const onSkipIdleChange = useStableCallback((next: boolean) => {
      setSkipIdle(next);
      const activeSession = sessionRef.current;
      if (next && activeSession && phase.kind === 'ready' && phase.playback === 'playing') {
        updateOffset(jumpOverIdle(activeSession.getCurrentOffsetMs()));
      }
    });

    useImperativeHandle(
      ref,
      () => ({
        seek,
        play,
        pause,
        getCurrentOffsetMs: () => sessionRef.current?.getCurrentOffsetMs() ?? lastOffsetRef.current,
      }),
      [seek, play, pause]
    );

    const prompt: StagePrompt | undefined = rendererError
      ? { kind: 'failed', error: rendererError, onRetry: onRestart ?? retry }
      : promptForPhase(phase, recording, retry);
    const notice = noticeForPhase(phase, { onRetry: retryLoading, onContinue: continueLoading });

    return (
      <section
        ref={setSection}
        css={[layout.layout, hasBorder && layout.border, borderRadius === 'm' && layout.rounded]}
        aria-label={PLAYER_ARIA_LABEL}
        data-test-subj={dataTestSubj}
        data-session-id={sessionId}
      >
        {prompt && (
          <div css={layout.empty}>
            <StatePrompt prompt={prompt} />
          </div>
        )}
        {phase.kind === 'ready' && !rendererError && (
          <>
            {notice && <LoadingNoticeCallout notice={notice} borderRadius={borderRadius} />}
            {!session && <EuiProgress size="xs" color="primary" />}
            <PlayerStage
              viewport={viewport}
              onRootChange={setRoot}
              onClick={
                session &&
                togglePlaybackOnClick &&
                phase.kind === 'ready' &&
                phase.playback !== 'buffering'
                  ? toggleFromStage
                  : undefined
              }
            >
              {caption && <AnnotationCaption text={caption} />}
              {feedback && (
                <PlaybackFeedback key={feedback.id} kind={feedback.kind} onDone={clearFeedback} />
              )}
            </PlayerStage>
            {session && (
              <PlayerControlsBar
                timeline={{
                  offsetMs,
                  durationMs,
                  loadedEndMs: loadedEnd,
                  startTimestamp,
                  markers: allMarkers,
                  markerStyles: allMarkerStyles,
                  idleRanges,
                  onSeek: seek,
                }}
                controls={{
                  playback: phase.playback,
                  offsetMs,
                  durationMs,
                  speed,
                  skipIdle,
                  isInactive,
                  rewindMs,
                  actions,
                  fullscreen: fullscreen.isSupported
                    ? { isFullscreen: fullscreen.isFullscreen, onToggle: fullscreen.toggle }
                    : undefined,
                  onPlay: play,
                  onPause: pause,
                  onRewind: rewind,
                  onRestart: restart,
                  onSpeedChange: setSpeed,
                  onSkipIdleChange,
                }}
              />
            )}
          </>
        )}
      </section>
    );
  }
);

/**
 * Plays back a recorded session. The recording is supplied by the host through `recording`; the
 * player pages it in, renders it in rrweb's sandboxed frame and keeps the timeline in sync.
 * Changing `sessionId` starts over with a fresh player.
 */
export const SessionReplayPlayer = forwardRef<SessionReplayPlayerHandle, SessionReplayPlayerProps>(
  function SessionReplayPlayer(props, ref) {
    const [attempt, setAttempt] = useState(0);
    const restart = useCallback(() => setAttempt((count) => count + 1), []);
    return (
      <SessionReplayPlayerView
        key={`${props.sessionId}:${attempt}`}
        ref={ref}
        {...props}
        onRestart={restart}
      />
    );
  }
);

/** The player with the seams that tests use; not part of the package's public surface. */
export const SessionReplayPlayerForTests = SessionReplayPlayerView;
