/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { TimeRange } from '../../../../common/entity_analytics/home/constants';
import type { TileDeltaFailure } from '../home/needs_attention_tiles/data';

const TREND_UPWARD = '\u{2191}';
const TREND_DOWNWARD = '\u{2193}';
const TREND_NONE = '=';

export const notEnoughHistory = i18n.translate(
  'xpack.securitySolution.entityAnalytics.needsAttention.deltaNoHistory',
  { defaultMessage: 'Not enough history' }
);

/** How much history the comparison needs: this period and the one before it. */
const HISTORY_NEEDED: Record<TimeRange, string> = {
  '24h': i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.history24h', {
    defaultMessage: '48 hours',
  }),
  '7d': i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.history7d', {
    defaultMessage: '14 days',
  }),
  '30d': i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.history30d', {
    defaultMessage: '60 days',
  }),
};

export const getNotEnoughHistoryTooltip = (timeRange: TimeRange) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.deltaNoHistoryTip', {
    defaultMessage:
      'Comparing needs twice the selected range of history: this period and the one before it. The comparison will be available after {duration} of data.',
    values: { duration: HISTORY_NEEDED[timeRange] },
  });

export const COMPARISON_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.needsAttention.comparisonUnavailable',
  { defaultMessage: 'Comparison unavailable' }
);

export const COMPARISON_FAILURE_TOOLTIP: Record<TileDeltaFailure, string> = {
  delta: i18n.translate(
    'xpack.securitySolution.entityAnalytics.needsAttention.comparisonFailedTip',
    { defaultMessage: "Couldn't load the previous period to compare with." }
  ),
  history: i18n.translate(
    'xpack.securitySolution.entityAnalytics.needsAttention.historyCheckFailedTip',
    { defaultMessage: "Couldn't check how much history is available to compare with." }
  ),
};

export const getVsPreviousPeriod = (timeRange: TimeRange) =>
  i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.vsPreviousWindow', {
    defaultMessage: 'vs. previous {window}',
    values: { window: timeRange },
  });

export interface TrendBadgeColors {
  backgroundColor: string;
  textColor: string;
  icon: string;
}

/**
 * Lens CompareTo secondary-metric palette with Trend reversed: for these tiles an increase is
 * bad (red) and a decrease is good (green); no change is grey.
 */
export const getTrendReversedBadgeColors = (
  delta: number,
  euiTheme: UseEuiTheme['euiTheme']
): TrendBadgeColors => {
  if (delta === 0) {
    return {
      backgroundColor: euiTheme.colors.backgroundLightText,
      textColor: euiTheme.colors.textParagraph,
      icon: TREND_NONE,
    };
  }
  return delta < 0
    ? {
        backgroundColor: euiTheme.colors.backgroundLightSuccess,
        textColor: euiTheme.colors.textSuccess,
        icon: TREND_DOWNWARD,
      }
    : {
        backgroundColor: euiTheme.colors.backgroundLightDanger,
        textColor: euiTheme.colors.textDanger,
        icon: TREND_UPWARD,
      };
};

/** From this size on, a tile number is shortened: precision at that scale does not help triage. */
const COMPACT_NUMBER_FROM = 10_000;

/** A tile number: exact below 10,000 (`5,678`), shortened from there (`10K`, `10.5K`, `1.2M`). */
export const formatTileNumber = (value: number): string =>
  Math.abs(value) >= COMPACT_NUMBER_FROM
    ? // Kibana's locale rather than the browser's, so the suffix matches the UI language (`K`, not en-GB `k`).
      new Intl.NumberFormat(i18n.getLocale(), {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(value)
    : value.toLocaleString();

/** Delta text formatted like the main number, e.g. `+3`, `+1,627` or `+10.5K`. */
export const formatDelta = (delta: number): string =>
  `${delta > 0 ? '+' : ''}${formatTileNumber(delta)}`;

/** What a screen reader hears for the same note: the visible text is shorter. */
export const notEnoughHistoryDescription = i18n.translate(
  'xpack.securitySolution.entityAnalytics.needsAttention.deltaNoHistoryDescription',
  { defaultMessage: 'Not enough history to compare' }
);

/** What the delta row says, for a screen reader: the signed change, or that the history is too short. */
export const getDeltaDescription = (
  shownDelta: number | undefined,
  showNoHistory: boolean
): string | undefined => {
  if (shownDelta === undefined) return showNoHistory ? notEnoughHistoryDescription : undefined;
  if (shownDelta === 0) {
    return i18n.translate(
      'xpack.securitySolution.entityAnalytics.needsAttention.ariaLabelNoChange',
      {
        defaultMessage: 'No change compared with the previous period',
      }
    );
  }
  // Exact, even where the badge shortens it.
  const amount = Math.abs(shownDelta).toLocaleString();
  return shownDelta > 0
    ? i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.ariaLabelUp', {
        defaultMessage: 'Up {amount} compared with the previous period',
        values: { amount },
      })
    : i18n.translate('xpack.securitySolution.entityAnalytics.needsAttention.ariaLabelDown', {
        defaultMessage: 'Down {amount} compared with the previous period',
        values: { amount },
      });
};
