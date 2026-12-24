/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { StrictMode, Suspense, createRef } from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SessionReplayPlayer } from '..';
import { SessionReplayPlayerForTests } from './session_replay_player';
import { createFakeSessionFactory } from './test_helpers/fake_replayer_session';
import { createInMemoryLoader } from './test_helpers/in_memory_loader';
import {
  T0,
  clickEvent,
  fullSnapshotEvent,
  metaEvent,
  mutationEvent,
  videoSegmentEvent,
} from './test_helpers/replay_events';
import type { ReplayEvent, ReplayRecording, SessionReplayPlayerHandle } from './types';

/** Nine seconds long, with no user activity from 1 s to 8 s. */
const RECORDING: ReplayEvent[] = [
  metaEvent(T0),
  fullSnapshotEvent(T0 + 10),
  clickEvent(T0 + 1_000),
  clickEvent(T0 + 8_000),
  mutationEvent(T0 + 9_000),
];

const slider = () => screen.getByRole('slider', { name: 'Replay position' });

const setup = ({
  events = RECORDING,
  pageSize = 100,
  latencyMs = 0,
  failOnRequests,
  holdRequests,
  recording,
  props = {},
  sizeThresholdEvents,
  strict = false,
  withMeta = false,
}: {
  events?: ReplayEvent[];
  pageSize?: number;
  latencyMs?: number;
  failOnRequests?: number[];
  /** Requests that wait until `loader.release()` is called. */
  holdRequests?: number[];
  recording?: ReplayRecording;
  props?: Partial<React.ComponentProps<typeof SessionReplayPlayerForTests>>;
  sizeThresholdEvents?: number;
  /** Mounts in StrictMode, which runs every effect twice. */
  strict?: boolean;
  /** Tells the player how long the recording is before it has loaded. */
  withMeta?: boolean;
} = {}) => {
  const { factory, sessions } = createFakeSessionFactory();
  const loader = createInMemoryLoader(events, {
    pageSize,
    latencyMs,
    failOnRequests,
    holdRequests,
  });
  const onTimeUpdate = jest.fn();
  const ref = createRef<SessionReplayPlayerHandle>();
  const available: ReplayRecording = {
    status: 'available',
    loadEvents: loader.loadEvents,
    meta: withMeta ? { startTimestamp: T0, endTimestamp: T0 + 9_000 } : undefined,
  };
  const Mode = strict ? StrictMode : React.Fragment;
  const view = (id: string) => (
    <Mode>
      <SessionReplayPlayerForTests
        ref={ref}
        sessionId={id}
        recording={recording ?? available}
        onTimeUpdate={onTimeUpdate}
        internals={{ loadSessionFactory: async () => factory, sizeThresholdEvents }}
        {...props}
      />
    </Mode>
  );
  const utils = render(view('session-1'));
  return {
    ...utils,
    loader,
    sessions,
    onTimeUpdate,
    ref,
    rerenderWith: (id: string) => utils.rerender(view(id)),
  };
};

const untilReady = () => screen.findByRole('slider', { name: 'Replay position' });

describe('SessionReplayPlayer', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('through the package entry', () => {
    it('renders an accessible region for the session', async () => {
      render(
        <Suspense fallback={null}>
          <SessionReplayPlayer
            sessionId="session-1"
            recording={{ status: 'unavailable', reason: 'noRecording' }}
          />
        </Suspense>
      );

      const region = await screen.findByRole('region', { name: 'Session replay' });

      expect(region).toHaveAttribute('data-session-id', 'session-1');
    });
  });

  describe('states without a recording', () => {
    it.each([
      ['noRecording', 'No recording for this session'],
      ['sampledOut', 'This session was not recorded'],
      ['pastRetention', 'This recording is no longer available'],
    ] as const)('explains %s without loading anything', async (reason, title) => {
      const loadEvents = jest.fn();
      const loadSessionFactory = jest.fn();
      render(
        <SessionReplayPlayerForTests
          sessionId="s"
          recording={{ status: 'unavailable', reason }}
          internals={{ loadSessionFactory }}
        />
      );

      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
      expect(loadEvents).not.toHaveBeenCalled();
      expect(loadSessionFactory).not.toHaveBeenCalled();
    });

    it('shows the action the host supplies', async () => {
      render(
        <SessionReplayPlayerForTests
          sessionId="s"
          recording={{
            status: 'unavailable',
            reason: 'noRecording',
            action: <a href="#back">Back</a>,
          }}
        />
      );

      expect(await screen.findByRole('link', { name: 'Back' })).toBeInTheDocument();
    });

    it('reports a recording that has no events as missing', async () => {
      setup({ events: [] });

      expect(
        await screen.findByRole('heading', { name: 'No recording for this session' })
      ).toBeInTheDocument();
    });

    it('explains a recording with events but no snapshot', async () => {
      setup({ events: [metaEvent(T0), clickEvent(T0 + 1), clickEvent(T0 + 2)] });

      expect(await screen.findByTestId('sessionReplayIncomplete')).toBeInTheDocument();
    });
  });

  describe('loading', () => {
    it('shows progress, then the controls and the duration', async () => {
      setup({ latencyMs: 10 });

      expect(screen.getByText('Loading the recording')).toBeInTheDocument();
      await untilReady();

      expect(screen.getByTestId('sessionReplayClock')).toHaveTextContent('0:00 / 0:09');
    });

    it('names the frame the recorded page is shown in', async () => {
      const { container } = setup();
      await untilReady();

      await waitFor(() =>
        expect(container.querySelector('iframe')).toHaveAttribute('title', 'Recorded page')
      );
    });

    it('creates a single session with the playable events', async () => {
      const { sessions } = setup();
      await untilReady();

      await waitFor(() => expect(sessions.length).toBeGreaterThan(0));
      const live = sessions.filter((session) => !session.destroyed());

      expect(live).toHaveLength(1);
      expect(live[0].calls[0]).toBe('pause:0');
    });

    it('offers a retry when the first page fails and recovers', async () => {
      setup({ failOnRequests: [0] });

      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      expect(await untilReady()).toBeInTheDocument();
    });

    it('keeps the player running and offers a retry when a later page fails', async () => {
      setup({ pageSize: 4, failOnRequests: [1] });
      await untilReady();

      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

      await waitFor(() =>
        expect(screen.queryByTestId('sessionReplayLoadFailedNotice')).not.toBeInTheDocument()
      );
      expect(screen.getByTestId('sessionReplayClock')).toHaveTextContent('/ 0:09');
    });

    it('asks before loading a very long recording further', async () => {
      const { loader } = setup({ pageSize: 4, sizeThresholdEvents: 4 });
      await untilReady();

      const keepLoading = await screen.findByRole('button', { name: 'Keep loading' });
      expect(loader.requestedCursors).toHaveLength(1);
      fireEvent.click(keepLoading);

      await waitFor(() => expect(loader.requestedCursors).toHaveLength(2));
    });
  });

  describe('playback', () => {
    it('plays from the current position and pauses where it is', async () => {
      const { sessions, onTimeUpdate } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      expect(session().calls).toContain('play:0');
      act(() => session().advanceTo(2_500));
      fireEvent.click(screen.getByTestId('sessionReplayPause'));

      expect(session().calls).toContain('pause:2500');
      expect(onTimeUpdate).toHaveBeenCalledWith(2_500, 'paused');
      expect(screen.getByTestId('sessionReplayClock')).toHaveTextContent('0:02 / 0:09');
    });

    it('changes speed while paused without starting playback', async () => {
      const { sessions } = setup();
      await untilReady();

      fireEvent.click(screen.getByRole('button', { name: 'Playback speed, 1x' }));
      fireEvent.click(await screen.findByTestId('sessionReplaySpeedOption-4'));
      // EuiPopover positions itself on timers after it opens or closes; let them run inside `act`.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const session = sessions.filter((s) => !s.destroyed())[0];
      expect(session.speed()).toBe(4);
      expect(session.calls.some((call) => call.startsWith('play:'))).toBe(false);
    });

    it('seeks with the keyboard and reports it', async () => {
      const { sessions, onTimeUpdate } = setup();
      await untilReady();

      fireEvent.keyDown(slider(), { key: 'ArrowRight' });

      const session = sessions.filter((s) => !s.destroyed())[0];
      expect(session.calls).toContain('pause:5000');
      expect(onTimeUpdate).toHaveBeenCalledWith(5_000, 'seeked');
      expect(slider()).toHaveAttribute('aria-valuenow', '5000');
    });

    it('keeps playing after a seek while playing', async () => {
      const { sessions } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      fireEvent.keyDown(slider(), { key: 'End' });

      expect(session().calls.slice(-2)).toEqual(['pause:9000', 'play:9000']);
    });

    it('starts again from the beginning once it has ended', async () => {
      const { sessions, onTimeUpdate } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      act(() => session().finish());

      expect(onTimeUpdate).toHaveBeenCalledWith(9_000, 'ended');
      fireEvent.click(screen.getByRole('button', { name: 'Replay from the start' }));

      expect(session().calls.slice(-1)).toEqual(['play:0']);
    });

    it('goes back by five seconds unless the host says otherwise', async () => {
      const { sessions, onTimeUpdate } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];
      fireEvent.keyDown(slider(), { key: 'End' });

      fireEvent.click(screen.getByRole('button', { name: 'Back 5 seconds' }));

      expect(session().calls.slice(-1)).toEqual(['pause:4000']);
      expect(onTimeUpdate).toHaveBeenLastCalledWith(4_000, 'seeked');
    });

    it('goes back by the interval the host asks for and stops at the start', async () => {
      const { sessions } = setup({ props: { rewindMs: 2_000 } });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];
      fireEvent.keyDown(slider(), { key: 'End' });

      fireEvent.click(screen.getByRole('button', { name: 'Back 2 seconds' }));
      expect(session().calls.slice(-1)).toEqual(['pause:7000']);

      fireEvent.keyDown(slider(), { key: 'Home' });
      fireEvent.click(screen.getByRole('button', { name: 'Back 2 seconds' }));
      expect(session().calls.slice(-1)).toEqual(['pause:0']);
    });

    describe('host customisation', () => {
      afterEach(() => {
        Reflect.deleteProperty(document, 'fullscreenEnabled');
        Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
      });

      const allowFullscreen = () => {
        const requestFullscreen = jest.fn(() => Promise.resolve());
        Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
        Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
          value: requestFullscreen,
          configurable: true,
        });
        return requestFullscreen;
      };

      it('shows the host actions after the clock', async () => {
        setup({ props: { actions: <button type="button">Copy link</button> } });
        await untilReady();

        expect(screen.getByTestId('sessionReplayActions')).toHaveTextContent('Copy link');
      });

      it('leaves out the fullscreen button where the browser cannot do it', async () => {
        setup();
        await untilReady();

        expect(screen.queryByTestId('sessionReplayFullscreen')).not.toBeInTheDocument();
      });

      it('takes the player fullscreen', async () => {
        const requestFullscreen = allowFullscreen();
        setup();
        await untilReady();

        fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));

        expect(requestFullscreen).toHaveBeenCalledTimes(1);
        expect(requestFullscreen.mock.contexts[0]).toBe(
          screen.getByRole('region', { name: 'Session replay' })
        );
      });

      it('takes the element the host names fullscreen instead', async () => {
        const requestFullscreen = allowFullscreen();
        const hostElement = document.createElement('div');
        setup({ props: { fullscreenTarget: hostElement } });
        await untilReady();

        fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));

        expect(requestFullscreen.mock.contexts[0]).toBe(hostElement);
      });
    });

    it('opens at the requested offset', async () => {
      const { sessions } = setup({ props: { initialOffsetMs: 3_000 } });
      await untilReady();

      const session = sessions.filter((s) => !s.destroyed())[0];

      expect(session.calls[0]).toBe('pause:3000');
      expect(slider()).toHaveAttribute('aria-valuenow', '3000');
    });
  });

  describe('clicking the recording', () => {
    const stage = () => screen.getByTestId('sessionReplayStageClickLayer');
    const feedback = () => screen.queryByTestId('sessionReplayPlaybackFeedback');

    it('plays and pauses, showing what it did', async () => {
      const { sessions } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.click(stage());
      expect(session().calls).toContain('play:0');
      expect(feedback()).toHaveAttribute('data-kind', 'play');

      act(() => session().advanceTo(2_500));
      fireEvent.click(stage());
      expect(session().calls).toContain('pause:2500');
      expect(feedback()).toHaveAttribute('data-kind', 'pause');
    });

    it('removes the feedback after one second', async () => {
      jest.useFakeTimers();
      try {
        setup();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(50);
        });

        fireEvent.click(stage());
        expect(feedback()).toBeInTheDocument();
        act(() => {
          jest.advanceTimersByTime(999);
        });
        expect(feedback()).toBeInTheDocument();
        act(() => {
          jest.advanceTimersByTime(1);
        });

        expect(feedback()).not.toBeInTheDocument();
      } finally {
        jest.useRealTimers();
      }
    });

    it('shows no feedback when the controls or the handle change playback', async () => {
      const { ref } = setup();
      await untilReady();

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      fireEvent.click(screen.getByTestId('sessionReplayPause'));
      act(() => ref.current?.play());
      act(() => ref.current?.pause());

      expect(feedback()).not.toBeInTheDocument();
    });

    it('plays again from the start once it has ended', async () => {
      const { sessions } = setup();
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];
      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      act(() => session().finish());

      fireEvent.click(stage());

      expect(
        session()
          .calls.filter((call) => call.startsWith('play:'))
          .pop()
      ).toBe('play:0');
      expect(feedback()).toHaveAttribute('data-kind', 'play');
    });

    it('can be switched off, leaving the recording unclickable', async () => {
      setup({ props: { togglePlaybackOnClick: false } });
      await untilReady();

      expect(screen.queryByTestId('sessionReplayStageClickLayer')).not.toBeInTheDocument();
    });
  });

  describe('time reports and the handle', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    it('reports at a limited rate while playing', async () => {
      const { sessions, onTimeUpdate } = setup();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      const session = sessions.filter((s) => !s.destroyed())[0];
      onTimeUpdate.mockClear();

      for (let step = 1; step <= 20; step++) {
        act(() => {
          session.advanceTo(step * 50);
          jest.advanceTimersByTime(50);
        });
      }

      const playing = onTimeUpdate.mock.calls.filter(([, reason]) => reason === 'playing');
      expect(playing.length).toBeGreaterThanOrEqual(3);
      expect(playing.length).toBeLessThanOrEqual(5);
    });

    it('lets a host seek, play, pause and read the position', async () => {
      const { sessions, ref } = setup();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      const session = sessions.filter((s) => !s.destroyed())[0];

      act(() => ref.current?.seek(3_000));
      expect(ref.current?.getCurrentOffsetMs()).toBe(3_000);
      act(() => ref.current?.seek(60_000));
      expect(ref.current?.getCurrentOffsetMs()).toBe(9_000);
      act(() => ref.current?.seek(-5));
      act(() => ref.current?.play());
      act(() => ref.current?.pause());

      expect(session.calls).toEqual(
        expect.arrayContaining(['pause:3000', 'pause:9000', 'pause:0', 'play:0'])
      );
    });

    it('skips idle stretches only when asked to', async () => {
      const { sessions } = setup();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      const session = sessions.filter((s) => !s.destroyed())[0];
      fireEvent.click(screen.getByTestId('sessionReplayPlay'));

      act(() => {
        session.advanceTo(1_500);
        jest.advanceTimersByTime(50);
      });
      expect(session.calls).not.toContain('play:8000');

      fireEvent.click(screen.getByTestId('sessionReplaySkipIdle'));

      expect(session.calls).toContain('play:8000');
    });

    it('skips a quiet stretch at the end of the recording once it has all loaded', async () => {
      const { sessions } = setup({
        events: [
          metaEvent(T0),
          fullSnapshotEvent(T0 + 10),
          clickEvent(T0 + 1_000),
          mutationEvent(T0 + 9_000),
        ],
      });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      const session = sessions.filter((s) => !s.destroyed())[0];
      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      act(() => {
        session.advanceTo(1_500);
        jest.advanceTimersByTime(50);
      });

      fireEvent.click(screen.getByTestId('sessionReplaySkipIdle'));

      expect(session.calls).toContain('play:9000');
    });

    it('keeps the last position available after it has been unmounted', async () => {
      const { ref, unmount } = setup();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(50);
      });
      act(() => ref.current?.seek(4_000));
      const handle = ref.current;

      unmount();

      expect(handle?.getCurrentOffsetMs()).toBe(4_000);
    });
  });

  describe('when rrweb cannot start', () => {
    it('says so with an action that starts the player over', async () => {
      const onRestart = jest.fn();
      setup({
        props: {
          onRestart,
          internals: {
            loadSessionFactory: async () => {
              throw new Error('Loading chunk failed');
            },
          },
        },
      });

      expect(await screen.findByTestId('sessionReplayFailed')).toBeInTheDocument();
      expect(screen.getByText('Loading chunk failed')).toBeInTheDocument();
      expect(screen.queryByRole('slider', { name: 'Replay position' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('sessionReplayRetry'));

      expect(onRestart).toHaveBeenCalledTimes(1);
    });
  });

  describe('events that have not loaded yet', () => {
    it('waits for a seek target and then plays from it, when it was playing', async () => {
      const { sessions } = setup({ pageSize: 4, latencyMs: 200, withMeta: true });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];
      fireEvent.click(screen.getByTestId('sessionReplayPlay'));

      fireEvent.keyDown(slider(), { key: 'End' });

      await waitFor(() => expect(session().calls).toContain('play:9000'));
      expect(screen.queryByTestId('sessionReplayBuffering')).not.toBeInTheDocument();
    });

    it('waits for a seek target and stays paused there, when it was paused', async () => {
      const { sessions } = setup({ pageSize: 4, latencyMs: 200, withMeta: true });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.keyDown(slider(), { key: 'End' });

      await waitFor(() => expect(session().calls).toContain('pause:9000'));
      expect(session().calls).not.toContain('play:9000');
      expect(screen.queryByTestId('sessionReplayBuffering')).not.toBeInTheDocument();
      expect(screen.getByTestId('sessionReplayPlay')).toBeInTheDocument();
    });

    it('shows that it is waiting while the target loads', async () => {
      const { sessions, loader } = setup({ pageSize: 4, holdRequests: [1], withMeta: true });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.keyDown(slider(), { key: 'End' });

      expect(await screen.findByTestId('sessionReplayBuffering')).toBeInTheDocument();
      loader.release();
      await waitFor(() => expect(session().calls).toContain('pause:9000'));
      expect(screen.queryByTestId('sessionReplayBuffering')).not.toBeInTheDocument();
    });
  });

  describe('reaching the end of what has loaded', () => {
    it('waits for more instead of ending while pages are still arriving', async () => {
      const { sessions, loader } = setup({ pageSize: 4, holdRequests: [1], withMeta: true });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      act(() => session().finish());

      expect(await screen.findByTestId('sessionReplayBuffering')).toBeInTheDocument();
      loader.release();
      await waitFor(() => expect(session().calls).toContain('play:8001'));
    });
  });

  describe('retrying after a page failed', () => {
    it('continues playback from the end of the loaded part once the failed page loads', async () => {
      const { sessions } = setup({ pageSize: 4, failOnRequests: [1], withMeta: true });
      await untilReady();
      const session = () => sessions.filter((s) => !s.destroyed())[0];
      const retry = await screen.findByRole('button', { name: 'Try again' });

      fireEvent.click(screen.getByTestId('sessionReplayPlay'));
      act(() => session().finish());
      expect(await screen.findByTestId('sessionReplayReplay')).toBeInTheDocument();

      fireEvent.click(retry);

      await waitFor(() => expect(session().calls).toContain('play:8001'));
      expect(screen.queryByTestId('sessionReplayReplay')).not.toBeInTheDocument();
    });
  });

  describe('lifecycle', () => {
    it('destroys the session on unmount', async () => {
      const { sessions, unmount } = setup({ strict: true });
      await untilReady();

      unmount();

      expect(sessions.every((session) => session.destroyed())).toBe(true);
    });

    it('starts over for another session', async () => {
      const { sessions, rerenderWith, loader } = setup({ strict: true });
      await untilReady();
      const first = sessions.filter((s) => !s.destroyed())[0];

      rerenderWith('session-2');
      await untilReady();

      await waitFor(() => expect(first.destroyed()).toBe(true));
      expect(loader.requestedCursors.length).toBeGreaterThanOrEqual(2);
      await waitFor(() => expect(sessions.filter((s) => !s.destroyed())).toHaveLength(1));
    });

    it('survives being mounted and unmounted repeatedly', async () => {
      for (let round = 0; round < 5; round++) {
        const { unmount } = setup({ strict: true });
        await untilReady();
        unmount();
      }
    });
  });

  describe('frame', () => {
    const player = () => screen.getByTestId('sessionReplayPlayer');
    const radiusOf = (element: HTMLElement) =>
      getComputedStyle(element).getPropertyValue('border-radius');

    it('has no border and square corners by default', async () => {
      setup();
      await untilReady();

      expect(getComputedStyle(player()).borderTopStyle).not.toBe('solid');
      expect(radiusOf(player())).toBe('');
    });

    it('draws the theme border when asked to', async () => {
      setup({ props: { hasBorder: true } });
      await untilReady();

      expect(getComputedStyle(player()).borderTopStyle).toBe('solid');
    });

    it('rounds its corners and the notice above the recording to the same radius', async () => {
      setup({
        pageSize: 4,
        failOnRequests: [1],
        withMeta: true,
        props: { borderRadius: 'm' },
      });
      await untilReady();

      const notice = await screen.findByTestId('sessionReplayLoadFailedNotice');

      expect(radiusOf(player())).toMatch(/[1-9]/);
      expect(radiusOf(notice)).toBe(radiusOf(player()));
    });

    it('keeps the notice square when the player is', async () => {
      setup({ pageSize: 4, failOnRequests: [1], withMeta: true });
      await untilReady();

      const notice = await screen.findByTestId('sessionReplayLoadFailedNotice');

      expect(radiusOf(notice)).toMatch(/^0(px)?$/);
    });
  });

  describe('Android B2 video recordings', () => {
    beforeEach(() => {
      jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
      jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
      jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('renders and plays multi-segment MP4/H.264 recordings via same-origin URLs without loading rrweb', async () => {
      const seg0Url =
        '/internal/digital_experience/applications/trailmap/sessions/android-session-1/replay/video/seg-0/0';
      const seg1Url =
        '/internal/digital_experience/applications/trailmap/sessions/android-session-1/replay/video/seg-0/1';
      const videoEvents = [
        videoSegmentEvent({
          startTimestamp: T0,
          endTimestamp: T0 + 15_000,
          width: 540,
          height: 1200,
          url: seg0Url,
        }),
        videoSegmentEvent({
          startTimestamp: T0 + 15_000,
          endTimestamp: T0 + 30_000,
          width: 540,
          height: 1200,
          url: seg1Url,
        }),
      ];
      const loader = createInMemoryLoader(videoEvents, { pageSize: 10 });
      const { container, unmount } = render(
        <SessionReplayPlayerForTests
          sessionId="android-session-1"
          recording={{ status: 'available', loadEvents: loader.loadEvents }}
        />
      );

      await waitFor(() => expect(container.querySelector('video')).toBeInTheDocument());
      expect(container.querySelector('video')?.getAttribute('src')).toBe(seg0Url);
      expect(slider()).toHaveAttribute('aria-valuemax', '30000');

      fireEvent.click(screen.getByRole('button', { name: 'Play' }));
      expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
      unmount();
    });
  });
});
