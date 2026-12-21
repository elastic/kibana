/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css, keyframes } from '@emotion/react';
import { euiCanAnimate, EuiHealth, EuiText, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { STATS_BATCH_DEBOUNCE_MS } from '../../../../unit_stats/state_management/constants';
import { ACTIVITY_STATUS, type ActivityStatus } from './activity_status';
import { useDelayedVisible } from './use_delayed_visible';

/**
 * - `dot`: a source or destination. Loading and Waiting have a subdued dot and read "Waiting for
 *   data".
 * - `compact`: a processing node, a small pill. Loading and Waiting are pulsing text with no dot,
 *   and read "Waiting".
 */
export const ACTIVITY_LINE_VARIANT = {
  dot: 'dot',
  compact: 'compact',
} as const;

export type ActivityLineVariant =
  (typeof ACTIVITY_LINE_VARIANT)[keyof typeof ACTIVITY_LINE_VARIANT];

/** The text of Something went wrong on the compact node. */
const COMPACT_FAILED_TEXT = i18n.translate('xpack.streams.canvas.activity.compactFailedText', {
  defaultMessage: 'Failed',
});

const LABELS = {
  waiting: i18n.translate('xpack.streams.canvas.activity.waitingForDataText', {
    defaultMessage: 'Waiting for data',
  }),
  compactWaiting: i18n.translate('xpack.streams.canvas.activity.waitingText', {
    defaultMessage: 'Waiting',
  }),
  somethingWentWrong: i18n.translate('xpack.streams.canvas.activity.somethingWentWrongText', {
    defaultMessage: 'Something went wrong.',
  }),
  unitNotDetected: i18n.translate('xpack.streams.canvas.activity.unitNotDetectedTooltip', {
    defaultMessage: "The unit's deployment was not detected. If this continues, contact support.",
  }),
};

const pulse = keyframes`
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.4;
  }
`;

/** Stops under reduced motion, because `euiCanAnimate` is empty there. */
const pulseCss = css`
  ${euiCanAnimate} {
    animation: ${pulse} 1.6s ease-in-out infinite;
  }
`;

export interface ActivityError {
  /** Set for a failed measurement. A down unit has no code. */
  code?: string;
  reason: string;
}

/** Why a node is red when its unit is down. */
export const UNIT_NOT_DETECTED_ERROR: ActivityError = { reason: LABELS.unitNotDetected };

interface ActivityStatusLineProps {
  /** Unset for a node with nothing to measure, which shows no line. */
  status: ActivityStatus | undefined;
  variant: ActivityLineVariant;
  /** Why the node went wrong. Shown in a tooltip on Something went wrong. */
  error?: ActivityError;
  dataTestSubj: string;
}

const getErrorTooltip = ({ code, reason }: ActivityError): string => {
  if (!code) return reason;
  return reason ? `${reason} (${code})` : code;
};

/**
 * The line of a node for Loading, Waiting and Something went wrong. It renders nothing for
 * Running and No data, which the node shows as its own numbers. Loading waits for the batching
 * delay of the stats, so a fast load never flashes.
 */
export const ActivityStatusLine = ({
  status,
  variant,
  error,
  dataTestSubj,
}: ActivityStatusLineProps) => {
  const showLoading = useDelayedVisible(
    status === ACTIVITY_STATUS.loading,
    STATS_BATCH_DEBOUNCE_MS
  );

  if (status === ACTIVITY_STATUS.somethingWentWrong) {
    const text =
      variant === ACTIVITY_LINE_VARIANT.compact ? COMPACT_FAILED_TEXT : LABELS.somethingWentWrong;
    const line = (
      <EuiText
        size="xs"
        color="danger"
        // With a reason, the text anchors a tooltip, so it takes focus to open it by keyboard.
        tabIndex={error ? 0 : undefined}
        data-test-subj={dataTestSubj}
      >
        {text}
      </EuiText>
    );
    return error ? <EuiToolTip content={getErrorTooltip(error)}>{line}</EuiToolTip> : line;
  }

  // Loading looks the same as Waiting, so every wait has one look.
  if (status !== ACTIVITY_STATUS.waiting && !showLoading) {
    return null;
  }

  if (variant === ACTIVITY_LINE_VARIANT.compact) {
    return (
      <EuiText size="xs" color="subdued" css={pulseCss} data-test-subj={dataTestSubj}>
        {LABELS.compactWaiting}
      </EuiText>
    );
  }

  return (
    <EuiHealth color="subdued" textSize="xs" css={pulseCss} data-test-subj={dataTestSubj}>
      {LABELS.waiting}
    </EuiHealth>
  );
};
