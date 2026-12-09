/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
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
  formatRewindLabel,
} from '../translations';
import { ControlDivider } from './control_divider';
import { ControlIconButton } from './control_icon_button';
import { SpeedMenu } from './speed_menu';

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

const styles = {
  root: ({ euiTheme }: UseEuiTheme) => css`
    padding-inline: ${euiTheme.size.base};
  `,
  /** Speed, skip and fullscreen wrap as one unit, so a divider is never left at the end of a row. */
  trailingGroup: css`
    margin-inline-start: auto;
  `,
  clock: ({ euiTheme }: UseEuiTheme) => css`
    /* Equal-width digits keep the clock from shifting the controls beside it as the time changes. */
    font-variant-numeric: tabular-nums;
    min-width: ${euiTheme.size.xxxl};
  `,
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
  const controlStyles = useMemoCss(styles);
  const isBuffering = playback === 'buffering';
  const rewindLabel = formatRewindLabel(Math.round(rewindMs / 1000));

  return (
    <EuiFlexGroup
      alignItems="center"
      gutterSize="s"
      responsive={false}
      wrap
      css={controlStyles.root}
      data-test-subj="sessionReplayControls"
    >
      <EuiFlexItem grow={false}>
        {playback === 'playing' || isBuffering ? (
          <ControlIconButton
            label={PAUSE_LABEL}
            iconType="pause"
            onClick={onPause}
            data-test-subj="sessionReplayPause"
          />
        ) : playback === 'ended' ? (
          <ControlIconButton
            label={REPLAY_LABEL}
            iconType="undo"
            onClick={onRestart}
            data-test-subj="sessionReplayReplay"
          />
        ) : (
          <ControlIconButton
            label={PLAY_LABEL}
            iconType="play"
            onClick={onPlay}
            data-test-subj="sessionReplayPlay"
          />
        )}
      </EuiFlexItem>
      <ControlDivider />
      <EuiFlexItem grow={false}>
        <ControlIconButton
          label={rewindLabel}
          iconType="clockCounter"
          onClick={onRewind}
          data-test-subj="sessionReplayRewind"
        />
      </EuiFlexItem>
      <ControlDivider />
      <EuiFlexItem grow={false}>
        <EuiText
          size="s"
          color="subdued"
          css={controlStyles.clock}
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
          <ControlDivider />
          <EuiFlexItem grow={false} data-test-subj="sessionReplayActions">
            {actions}
          </EuiFlexItem>
        </>
      )}
      <EuiFlexItem grow={false} css={controlStyles.trailingGroup}>
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap={true}>
          <EuiFlexItem grow={false}>
            <SpeedMenu speed={speed} onSpeedChange={onSpeedChange} />
          </EuiFlexItem>
          <ControlDivider />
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
          {fullscreen && (
            <>
              <ControlDivider />
              <EuiFlexItem grow={false}>
                {fullscreen.isFullscreen ? (
                  <ControlIconButton
                    label={EXIT_FULLSCREEN_LABEL}
                    iconType="fullScreenExit"
                    onClick={fullscreen.onToggle}
                    data-test-subj="sessionReplayExitFullscreen"
                  />
                ) : (
                  <ControlIconButton
                    label={FULLSCREEN_LABEL}
                    iconType="fullScreen"
                    onClick={fullscreen.onToggle}
                    data-test-subj="sessionReplayFullscreen"
                  />
                )}
              </EuiFlexItem>
            </>
          )}
        </EuiFlexGroup>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
