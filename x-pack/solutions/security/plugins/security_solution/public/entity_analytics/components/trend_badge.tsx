/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { formatDelta, getTrendReversedBadgeColors } from './needs_attention/signal_delta';

const BADGE_HEIGHT = 20;

interface TrendBadgeProps {
  delta: number;
  'data-test-subj'?: string;
}

export const TrendBadge: React.FC<TrendBadgeProps> = ({
  delta,
  'data-test-subj': dataTestSubj,
}) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize } = useEuiFontSize('xs');
  const { backgroundColor, textColor, icon } = getTrendReversedBadgeColors(delta, euiTheme);

  return (
    <span
      css={css`
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        overflow: hidden;
        block-size: ${BADGE_HEIGHT}px;
        padding-inline: ${euiTheme.size.s};
        border: ${euiTheme.border.width.thin} solid transparent;
        border-radius: ${euiTheme.size.l};
        box-sizing: border-box;
        font-size: ${fontSize};
        line-height: 1;
        font-weight: ${euiTheme.font.weight.medium};
        background-color: ${backgroundColor};
        color: ${textColor};
      `}
      data-test-subj={dataTestSubj}
    >
      <span>{formatDelta(delta)}</span>
      <span
        aria-hidden
        css={css`
          margin-inline-start: ${euiTheme.size.xs};
        `}
      >
        {icon}
      </span>
    </span>
  );
};
