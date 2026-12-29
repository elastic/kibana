/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { css, keyframes } from '@emotion/react';
import { EuiIcon, transparentize } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';

export type PlaybackFeedbackKind = 'play' | 'pause';

/** How long the feedback stays before it is removed; the animation spans the same time. */
export const PLAYBACK_FEEDBACK_DURATION_MS = 1_000;

const fade = keyframes`
  0% { opacity: 0; }
  10% { opacity: 1; }
  100% { opacity: 0; }
`;

const grow = keyframes`
  0% { transform: translate(-50%, -50%) scale(0.6); }
  10% { transform: translate(-50%, -50%) scale(1); }
  100% { transform: translate(-50%, -50%) scale(1.5); }
`;

const styles = {
  circle: ({ euiTheme }: UseEuiTheme) => css`
    position: absolute;
    top: 50%;
    left: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 72px;
    height: 72px;
    border-radius: 50%;
    background-color: ${transparentize(euiTheme.colors.plainDark, 0.6)};
    pointer-events: none;
    opacity: 0;
    transform: translate(-50%, -50%);
    animation: ${fade} ${PLAYBACK_FEEDBACK_DURATION_MS}ms ease-out forwards;
    @media (prefers-reduced-motion: no-preference) {
      animation:
        ${fade} ${PLAYBACK_FEEDBACK_DURATION_MS}ms ease-out forwards,
        ${grow} ${PLAYBACK_FEEDBACK_DURATION_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
    }
  `,
};

export interface PlaybackFeedbackProps {
  /** What the viewer's click did. */
  kind: PlaybackFeedbackKind;
  /** Called once the feedback has run its course. */
  onDone: () => void;
}

/**
 * A translucent circle with the icon of what a click on the recording just did, which grows and
 * fades out over the recording. Purely visual: it takes no pointer events and is hidden from
 * assistive technology, which hears the state change through the controls.
 */
export const PlaybackFeedback = ({ kind, onDone }: PlaybackFeedbackProps) => {
  const feedbackStyles = useMemoCss(styles);

  useEffect(() => {
    const timer = setTimeout(onDone, PLAYBACK_FEEDBACK_DURATION_MS);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div
      css={feedbackStyles.circle}
      aria-hidden="true"
      data-test-subj="sessionReplayPlaybackFeedback"
      data-kind={kind}
    >
      <EuiIcon type={kind} size="xl" color="ghost" aria-hidden="true" />
    </div>
  );
};
