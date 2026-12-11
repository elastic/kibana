/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PlayerControls } from './player_controls';
import type { PlayerControlsProps } from './player_controls';

/** EuiPopover positions itself on timers after it opens or closes; let them run inside `act`. */
const settlePopover = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

const renderControls = (props: Partial<PlayerControlsProps> = {}) => {
  const handlers = {
    onPlay: jest.fn(),
    onPause: jest.fn(),
    onRewind: jest.fn(),
    onRestart: jest.fn(),
    onSpeedChange: jest.fn(),
    onSkipIdleChange: jest.fn(),
  };
  render(
    <PlayerControls
      playback="paused"
      offsetMs={65_000}
      durationMs={125_000}
      speed={1}
      skipIdle={false}
      isInactive={false}
      rewindMs={5_000}
      {...handlers}
      {...props}
    />
  );
  return handlers;
};

describe('PlayerControls', () => {
  it('shows the position and the duration', () => {
    renderControls();

    expect(screen.getByTestId('sessionReplayClock')).toHaveTextContent('1:05 / 2:05');
  });

  it('plays when paused', () => {
    const { onPlay } = renderControls();

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it.each(['playing', 'buffering'] as const)('pauses while %s', (playback) => {
    const { onPause } = renderControls({ playback });

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));

    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('offers a replay from the start once ended', () => {
    const { onRestart, onPlay } = renderControls({ playback: 'ended' });

    expect(screen.getByTestId('sessionReplayReplay')).toBeInTheDocument();
    expect(screen.queryByTestId('sessionReplayPlay')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Replay from the start' }));

    expect(onRestart).toHaveBeenCalledTimes(1);
    expect(onPlay).not.toHaveBeenCalled();
  });

  describe('going back', () => {
    it('goes back when asked to', () => {
      const { onRewind } = renderControls();

      fireEvent.click(screen.getByRole('button', { name: 'Back 5 seconds' }));

      expect(onRewind).toHaveBeenCalledTimes(1);
    });

    it.each([
      [1_000, 'Back 1 second'],
      [10_000, 'Back 10 seconds'],
      [30_000, 'Back 30 seconds'],
    ])('names the button after the interval (%d ms)', (rewindMs, name) => {
      renderControls({ rewindMs });

      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    });
  });

  describe('speed', () => {
    it('shows the current speed on the button', () => {
      renderControls({ speed: 2 });

      expect(screen.getByRole('button', { name: 'Playback speed, 2x' })).toHaveTextContent('2x');
    });

    it('offers every speed in a menu and marks the current one', async () => {
      renderControls({ speed: 2 });

      fireEvent.click(screen.getByRole('button', { name: 'Playback speed, 2x' }));

      for (const speed of ['0.5', '1', '2', '4', '8']) {
        expect(await screen.findByTestId(`sessionReplaySpeedOption-${speed}`)).toBeInTheDocument();
      }
      expect(screen.getByTestId('sessionReplaySpeedOption-2')).toHaveAttribute(
        'aria-selected',
        'true'
      );
      expect(screen.getByTestId('sessionReplaySpeedOption-4')).toHaveAttribute(
        'aria-selected',
        'false'
      );
      await settlePopover();
    });

    it('changes the speed and closes the menu', async () => {
      const { onSpeedChange } = renderControls();

      fireEvent.click(screen.getByRole('button', { name: 'Playback speed, 1x' }));
      fireEvent.click(await screen.findByTestId('sessionReplaySpeedOption-4'));
      await settlePopover();

      expect(onSpeedChange).toHaveBeenCalledWith(4);
      expect(screen.getByRole('button', { name: 'Playback speed, 1x' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    });
  });

  describe('skipping inactivity', () => {
    it('turns it on when it is off', () => {
      const { onSkipIdleChange } = renderControls();

      fireEvent.click(screen.getByRole('button', { name: 'Skip inactivity' }));

      expect(onSkipIdleChange).toHaveBeenCalledWith(true);
    });

    it('turns it off when it is on and shows that it is on', () => {
      const { onSkipIdleChange } = renderControls({ skipIdle: true });
      const button = screen.getByRole('button', { name: 'Skipping inactivity' });

      expect(button).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(button);

      expect(onSkipIdleChange).toHaveBeenCalledWith(false);
    });

    it('is not pressed while off', () => {
      renderControls();

      expect(screen.getByRole('button', { name: 'Skip inactivity' })).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    });
  });

  it('colours the clock differently while the playhead is inactive', () => {
    const { unmount } = render(
      <PlayerControls
        playback="paused"
        offsetMs={0}
        durationMs={1_000}
        speed={1}
        skipIdle={false}
        isInactive={false}
        rewindMs={5_000}
        onPlay={jest.fn()}
        onPause={jest.fn()}
        onRewind={jest.fn()}
        onRestart={jest.fn()}
        onSpeedChange={jest.fn()}
        onSkipIdleChange={jest.fn()}
      />
    );
    const active = getComputedStyle(screen.getByTestId('sessionReplayClock')).color;
    unmount();

    renderControls({ isInactive: true });
    const inactive = getComputedStyle(screen.getByTestId('sessionReplayClock')).color;

    expect(inactive).not.toBe(active);
  });

  describe('fullscreen', () => {
    it('leaves the button out when the browser cannot do it', () => {
      renderControls();

      expect(screen.queryByTestId('sessionReplayFullscreen')).not.toBeInTheDocument();
    });

    it('toggles fullscreen and names the button after what it will do', () => {
      const onToggle = jest.fn();
      const { rerender } = render(
        <PlayerControls
          playback="paused"
          offsetMs={0}
          durationMs={1_000}
          speed={1}
          skipIdle={false}
          isInactive={false}
          rewindMs={5_000}
          fullscreen={{ isFullscreen: false, onToggle }}
          onPlay={jest.fn()}
          onPause={jest.fn()}
          onRewind={jest.fn()}
          onRestart={jest.fn()}
          onSpeedChange={jest.fn()}
          onSkipIdleChange={jest.fn()}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
      expect(onToggle).toHaveBeenCalledTimes(1);

      rerender(
        <PlayerControls
          playback="paused"
          offsetMs={0}
          durationMs={1_000}
          speed={1}
          skipIdle={false}
          isInactive={false}
          rewindMs={5_000}
          fullscreen={{ isFullscreen: true, onToggle }}
          onPlay={jest.fn()}
          onPause={jest.fn()}
          onRewind={jest.fn()}
          onRestart={jest.fn()}
          onSpeedChange={jest.fn()}
          onSkipIdleChange={jest.fn()}
        />
      );

      expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();
      expect(screen.getByTestId('sessionReplayExitFullscreen')).toBeInTheDocument();
      expect(screen.queryByTestId('sessionReplayFullscreen')).not.toBeInTheDocument();
    });
  });

  describe('host actions', () => {
    it('shows them after the clock', () => {
      renderControls({ actions: <button type="button">Copy link</button> });

      expect(screen.getByTestId('sessionReplayActions')).toContainElement(
        screen.getByRole('button', { name: 'Copy link' })
      );
    });

    it('shows nothing extra without them', () => {
      renderControls();

      expect(screen.queryByTestId('sessionReplayActions')).not.toBeInTheDocument();
    });
  });

  it('shows a busy indicator only while buffering', () => {
    renderControls({ playback: 'buffering' });
    expect(screen.getByTestId('sessionReplayBuffering')).toBeInTheDocument();
  });

  it('shows no busy indicator otherwise', () => {
    renderControls({ playback: 'playing' });
    expect(screen.queryByTestId('sessionReplayBuffering')).not.toBeInTheDocument();
  });
});
