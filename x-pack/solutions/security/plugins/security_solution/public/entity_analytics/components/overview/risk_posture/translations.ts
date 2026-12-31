/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { TimeRange } from '../../home/queries/time_range';
import type { PostureLevel } from './risk_posture_types';

export const LEVEL_LABEL: Record<PostureLevel, string> = {
  Critical: i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.riskPosture.level.critical',
    { defaultMessage: 'Critical' }
  ),
  High: i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.level.high', {
    defaultMessage: 'High',
  }),
  Moderate: i18n.translate(
    'xpack.securitySolution.entityAnalytics.overview.riskPosture.level.moderate',
    { defaultMessage: 'Moderate' }
  ),
  Low: i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.level.low', {
    defaultMessage: 'Low',
  }),
};

export const RISK_POSTURE_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.title',
  {
    defaultMessage: 'Risk posture',
  }
);

/** Reads a time range such as "24h" or "7d" as "24 hours" or "7 days". */
const getPeriodLabel = (timeRange: TimeRange): string => {
  const amount = Number.parseInt(timeRange, 10);
  return timeRange.endsWith('h')
    ? i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.period.hours', {
        defaultMessage: '{amount, plural, one {# hour} other {# hours}}',
        values: { amount },
      })
    : i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.period.days', {
        defaultMessage: '{amount, plural, one {# day} other {# days}}',
        values: { amount },
      });
};

export const getSubtitle = (timeRange: TimeRange): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.subtitle', {
    defaultMessage: 'Entities by risk level over the last {period}',
    values: { period: getPeriodLabel(timeRange) },
  });

export const VS_PREVIOUS_PERIOD = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.vsPreviousPeriod',
  {
    defaultMessage: 'vs. previous period',
  }
);

export const NOT_ENOUGH_HISTORY_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.notEnoughHistory.title',
  {
    defaultMessage: 'Not enough history yet',
  }
);

export const NOT_ENOUGH_HISTORY_BODY = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.notEnoughHistory.body',
  {
    defaultMessage:
      'The chart will appear once the risk score history covers more of this time range.',
  }
);

export const FAILED_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.failed.title',
  {
    defaultMessage: "Couldn't load the risk level history",
  }
);

export const COUNTS_FAILED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.countsFailed',
  {
    defaultMessage: "Couldn't load the current risk level counts",
  }
);

export const PRIVILEGES_FAILED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.privilegesFailed',
  {
    defaultMessage: "Couldn't check your risk score privileges",
  }
);

export const STORE_UNAVAILABLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.storeUnavailable',
  {
    defaultMessage: 'The entity store has no entities to count yet.',
  }
);

export const getHeadlineLinkLabel = (label: string): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.headline.linkLabel', {
    defaultMessage: 'Show the {label} in All entities',
    values: { label: label.toLocaleLowerCase(i18n.getLocale()) },
  });

export const getTimedOutTitle = (seconds: number): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.timedOut.title', {
    defaultMessage: 'The risk level history took longer than {seconds} seconds to load',
    values: { seconds },
  });

export const ALL_LEVELS_HEADLINE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.headline.allLevels',
  {
    defaultMessage: 'Entities at low risk or above',
  }
);

/**
 * One level in the headline, in the form the list needs: "critical-" before another level and
 * "high-risk" for the last one, so "Critical- and high-risk entities". The hyphen, the ending and
 * the casing are the translators' to choose.
 */
export const getHeadlineLevelPart = (level: PostureLevel, isLast: boolean): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.headline.levelPart', {
    defaultMessage:
      '{level, select, Critical {critical} High {high} Moderate {moderate} Low {low} other {}}{isLast, select, true {-risk} other {-}}',
    values: { level, isLast: String(isLast) },
  });

/** `levels` is the joined list of the level parts, like "critical- and high-risk". */
export const getHeadlineLabel = (levels: string): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.headline.levels', {
    defaultMessage: '{levels} entities',
    values: { levels },
  });

export const getSpikeMarkerLabel = (before: number, after: number, date: string): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.markerLabel', {
    defaultMessage:
      'Spike: Critical and High entities rose from {before} to {after}, {date}',
    values: { before, after, date },
  });

export const SPIKE_BADGE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.badge',
  { defaultMessage: 'Spike' }
);

export const SPIKE_POPOVER_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.popoverTitle',
  { defaultMessage: 'What changed' }
);

export const SPIKE_WHAT_HAPPENED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.whatHappened',
  { defaultMessage: 'What happened:' }
);

export const getSpikeRiseSentence = (
  countBefore: number,
  countAfter: number,
  start: string,
  end: string
): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.rise', {
    defaultMessage:
      'critical- and high-risk entities rose from {countBefore, number} to {countAfter, number} between {start} and {end}.',
    values: { countBefore, countAfter, start, end },
  });

export const SPIKE_NOT_SETTLED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.notSettled',
  {
    defaultMessage:
      'There is not enough data after this rise yet to know whether it will hold, or become the new level.',
  }
);

export const SPIKE_ENTITIES_FAILED = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.entitiesFailed',
  { defaultMessage: "Couldn't load which entities moved." }
);

export const SPIKE_ENTITIES_LOADING = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.entitiesLoading',
  { defaultMessage: 'Loading the entities that moved' }
);

export const SPIKE_INVESTIGATE_BUTTON = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.spike.investigate',
  { defaultMessage: 'Investigate with AI' }
);
