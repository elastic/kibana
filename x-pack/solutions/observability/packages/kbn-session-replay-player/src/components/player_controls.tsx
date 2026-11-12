/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiPopover,
  EuiSelectable,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { formatClock } from '../model/time_format';
import type { PlaybackState } from '../model/player_state';
import {
  BUFFERING_LABEL,
  EXIT_FULLSCREEN_LABEL,
  FULLSCREEN_LABEL,
  PAUSE_LABEL,
  PLAY_LABEL,
  REPLAY_LABEL,
  SKIP_INACTIVITY_LABEL,
  SKIPPING_INACTIVITY_LABEL,
  SPEED_LABEL,
  formatRewindLabel,
  formatSpeedButtonLabel,
  formatSpeedOption,
} from '../translations';
import { PLAYBACK_SPEEDS } from './playback_speeds';

export interface PlayerControlsProps {
  playback: PlaybackState;
  offsetMs: number;
  durationMs: number;
  speed: number;
  skipIdle: boolean;
  /** The playhead is in a stretch without user activity. */
  isInactive: boolean;
  /** How far the back button jumps. */
  rewindMs: number;
  /** Host content shown after the clock, for example a button to copy a link to this moment. */
  actions?: ReactNode;
  /** Absent when the browser cannot show the player fullscreen; the button is then left out. */
  fullscreen?: { isFullscreen: boolean; onToggle: () => void };
  onPlay: () => void;
  onPause: () => void;
  onRewind: () => void;
  onRestart: () => void;
  onSpeedChange: (speed: number) => void;
  onSkipIdleChange: (skipIdle: boolean) => void;
}

/** A thin rule between groups of controls. */
const Divider = () => {
  const { euiTheme } = useEuiTheme();
  const styles = css`
    display: block;
    block-size: ${euiTheme.size.base};
    border-inline-start: 1px solid ${euiTheme.colors.borderBasePlain};
  `;
  return (
    <EuiFlexItem grow={false} aria-hidden="true">
      <span css={styles} />
    </EuiFlexItem>
  );
};

export const PlayerControls = ({
  playback,
  offsetMs,
  durationMs,
  speed,
  skipIdle,
  isInactive,
  rewindMs,
  actions,
  fullscreen,
  onPlay,
  onPause,
  onRewind,
  onRestart,
  onSpeedChange,
  onSkipIdleChange,
}: PlayerControlsProps) => {
  const { euiTheme } = useEuiTheme();
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const isPlaying = playback === 'playing';
  const isBuffering = playback === 'buffering';
  const isEnded = playback === 'ended';
  const rewindLabel = formatRewindLabel(Math.round(rewindMs / 1000));

  const clockStyles = css`
    font-variant-numeric: tabular-nums;
    min-width: ${euiTheme.size.xxxl};
  `;

  const speedOptions: EuiSelectableOption[] = PLAYBACK_SPEEDS.map((value) => ({
    key: String(value),
    label: formatSpeedOption(value),
    checked: value === speed ? 'on' : undefined,
    'data-test-subj': `sessionReplaySpeedOption-${value}`,
  }));

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="s"
      responsive={false}
      wrap
      data-test-subj="sessionReplayControls"
    >
      <EuiFlexItem grow={false}>
        {isPlaying || isBuffering ? (
          <EuiToolTip content={PAUSE_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType="pause"
              color="text"
              size="s"
              aria-label={PAUSE_LABEL}
              onClick={onPause}
              data-test-subj="sessionReplayPause"
            />
          </EuiToolTip>
        ) : (
          <EuiToolTip content={isEnded ? REPLAY_LABEL : PLAY_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon
              iconType={isEnded ? 'undo' : 'play'}
              color="text"
              size="s"
              aria-label={isEnded ? REPLAY_LABEL : PLAY_LABEL}
              onClick={isEnded ? onRestart : onPlay}
              data-test-subj="sessionReplayPlay"
            />
          </EuiToolTip>
        )}
      </EuiFlexItem>
      <Divider />
      <EuiFlexItem grow={false}>
        <EuiToolTip content={rewindLabel} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="clockCounter"
            color="text"
            size="s"
            aria-label={rewindLabel}
            onClick={onRewind}
            data-test-subj="sessionReplayRewind"
          />
        </EuiToolTip>
      </EuiFlexItem>
      <Divider />
      <EuiFlexItem grow={false}>
        <EuiText
          size="s"
          color="subdued"
          css={clockStyles}
          style={
            isInactive
              ? {
                  color: euiTheme.colors.vis.euiColorVis8,
                  fontWeight: euiTheme.font.weight.semiBold,
                }
              : undefined
          }
          data-test-subj="sessionReplayClock"
        >
          {formatClock(offsetMs)} / {formatClock(durationMs)}
        </EuiText>
      </EuiFlexItem>
      {isBuffering && (
        <EuiFlexItem grow={false}>
          <EuiLoadingSpinner
            size="m"
            aria-label={BUFFERING_LABEL}
            data-test-subj="sessionReplayBuffering"
          />
        </EuiFlexItem>
      )}
      {actions && (
        <>
          <Divider />
          <EuiFlexItem grow={false} data-test-subj="sessionReplayActions">
            {actions}
          </EuiFlexItem>
        </>
      )}
      <EuiFlexItem grow />
      <EuiFlexItem grow={false}>
        <EuiPopover
          aria-label={SPEED_LABEL}
          isOpen={isSpeedMenuOpen}
          closePopover={() => setIsSpeedMenuOpen(false)}
          panelPaddingSize="none"
          anchorPosition="upRight"
          button={
            <EuiToolTip content={SPEED_LABEL} disableScreenReaderOutput>
              <EuiButtonEmpty
                size="s"
                color="text"
                aria-label={formatSpeedButtonLabel(speed)}
                aria-haspopup="listbox"
                aria-expanded={isSpeedMenuOpen}
                onClick={() => setIsSpeedMenuOpen((open) => !open)}
                data-test-subj="sessionReplaySpeed"
              >
                {formatSpeedOption(speed)}
              </EuiButtonEmpty>
            </EuiToolTip>
          }
        >
          <EuiSelectable
            aria-label={SPEED_LABEL}
            singleSelection="always"
            options={speedOptions}
            listProps={{ onFocusBadge: false }}
            onChange={(_options, _event, changed) => {
              if (changed?.key) {
                onSpeedChange(Number(changed.key));
                setIsSpeedMenuOpen(false);
              }
            }}
          >
            {(list) => list}
          </EuiSelectable>
        </EuiPopover>
      </EuiFlexItem>
      <Divider />
      <EuiFlexItem grow={false}>
        <EuiButtonEmpty
          size="s"
          color="text"
          iconType={skipIdle ? 'check' : undefined}
          aria-pressed={skipIdle}
          onClick={() => onSkipIdleChange(!skipIdle)}
          data-test-subj="sessionReplaySkipIdle"
        >
          {skipIdle ? SKIPPING_INACTIVITY_LABEL : SKIP_INACTIVITY_LABEL}
        </EuiButtonEmpty>
      </EuiFlexItem>
      p{' '}
      {fullscreen && (
        <>
          <Divider />
          <EuiFlexItem grow={false}>
            <EuiToolTip
              content={fullscreen.isFullscreen ? EXIT_FULLSCREEN_LABEL : FULLSCREEN_LABEL}
              disableScreenReaderOutput
            >
              <EuiButtonIcon
                iconType={fullscreen.isFullscreen ? 'fullScreenExit' : 'fullScreen'}
                color="text"
                size="s"
                aria-label={fullscreen.isFullscreen ? EXIT_FULLSCREEN_LABEL : FULLSCREEN_LABEL}
                onClick={fullscreen.onToggle}
                data-test-subj="sessionReplayFullscreen"
              />
            </EuiToolTip>
          </EuiFlexItem>
        </>
      )}
    </EuiFlexGroup>
  );
};
