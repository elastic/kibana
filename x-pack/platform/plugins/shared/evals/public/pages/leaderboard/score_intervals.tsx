/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { LeaderboardModel } from '@kbn/evals-common';
import { formatInterval, formatPercent, getRunsHint } from './leaderboard_helpers';
import * as i18n from './translations';

const MODEL_LABEL_WIDTH = 260;
const VALUE_LABEL_WIDTH = 120;
const TRACK_HEIGHT = 8;
const DOT_SIZE = 12;

interface IntervalRow {
  model: LeaderboardModel;
  score: number;
  lower: number;
  upper: number;
}

const toRows = (models: LeaderboardModel[]): IntervalRow[] =>
  models
    .flatMap((model) => {
      const { status, score, scoreLower, scoreUpper } = model;
      return status === 'ranked' && score !== null && scoreLower !== null && scoreUpper !== null
        ? [{ model, score, lower: scoreLower, upper: scoreUpper }]
        : [];
    })
    .sort((a, b) => b.score - a.score);

/** One bar per ranked model, from the low to the high end of its 95% interval, coloured by tier. */
const IntervalBar: React.FC<{ row: IntervalRow }> = ({ row: { model, score, lower, upper } }) => {
  const { euiTheme } = useEuiTheme();
  const tierColors: Record<number, string> = {
    1: euiTheme.colors.success,
    2: euiTheme.colors.primary,
  };
  const color = (model.tier !== null && tierColors[model.tier]) || euiTheme.colors.mediumShade;
  const interval = formatInterval(model) ?? '';
  const hint = getRunsHint(model);

  return (
    <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false} css={{ width: MODEL_LABEL_WIDTH }}>
        <EuiText
          size="s"
          css={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          <strong>{model.modelId}</strong>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem>
        <div
          role="img"
          aria-label={i18n.getIntervalAriaLabel(model.modelId, formatPercent(score), interval)}
          css={{
            position: 'relative',
            height: DOT_SIZE,
            background: `linear-gradient(${euiTheme.colors.lightestShade}, ${euiTheme.colors.lightestShade}) center / 100% 2px no-repeat`,
          }}
        >
          <div
            css={{
              position: 'absolute',
              top: (DOT_SIZE - TRACK_HEIGHT) / 2,
              left: `${lower * 100}%`,
              width: `${Math.max(upper - lower, 0.005) * 100}%`,
              height: TRACK_HEIGHT,
              borderRadius: TRACK_HEIGHT / 2,
              backgroundColor: color,
              opacity: 0.35,
            }}
          />
          <div
            css={{
              position: 'absolute',
              top: 0,
              left: `calc(${score * 100}% - ${DOT_SIZE / 2}px)`,
              width: DOT_SIZE,
              height: DOT_SIZE,
              borderRadius: '50%',
              backgroundColor: color,
              border: `2px solid ${euiTheme.colors.emptyShade}`,
            }}
          />
        </div>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ width: VALUE_LABEL_WIDTH, textAlign: 'right' }}>
        <EuiText size="s" css={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <strong>{formatPercent(score)}</strong>{' '}
          <EuiText size="xs" color="subdued" component="span">
            {interval}
          </EuiText>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ minWidth: 150 }}>
        {hint === 'more_runs' && (
          <EuiToolTip content={i18n.RUNS_HINT_MORE_RUNS}>
            <EuiBadge color="hollow" tabIndex={0}>
              {i18n.INTERVALS_MORE_RUNS_BADGE}
            </EuiBadge>
          </EuiToolTip>
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/** How certain the ranking is: each ranked model's 95% score interval as a bar. */
export const ScoreIntervals: React.FC<{ models: LeaderboardModel[] }> = ({ models }) => {
  const rows = toRows(models);
  if (rows.length < 2) {
    return null;
  }
  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="evalsLeaderboardScoreIntervals">
      <EuiTitle size="xs">
        <h3>{i18n.INTERVALS_TITLE}</h3>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        <p>{i18n.INTERVALS_DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFlexGroup direction="column" gutterSize="s">
        {rows.map((row) => (
          <EuiFlexItem key={row.model.modelId}>
            <IntervalBar row={row} />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
