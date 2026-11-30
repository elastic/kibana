/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { ENVIRONMENT_ALL_VALUE, getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import type {
  MeasureUnit,
  ScorecardMeasure,
  ScorecardPeriod,
  ScorecardReport,
  ScorecardVerdict,
} from '../../../common/types/scorecard';

const NO_VALUE = '–';

const formatValue = (value: number | null, unit: MeasureUnit): string => {
  if (value === null) {
    return NO_VALUE;
  }
  switch (unit) {
    case 'count':
      return value.toLocaleString('en-US');
    case 'ms':
      return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
    case 'score':
      return value.toFixed(3);
    case 'rate':
      return value.toFixed(1);
    case 'ratio':
      return `${(value * 100).toFixed(2)}%`;
  }
};

const DIRECTION_LABELS: Record<ScorecardVerdict, string> = {
  better: i18n.translate('xpack.digitalExperience.report.summary.better', {
    defaultMessage: 'better',
  }),
  worse: i18n.translate('xpack.digitalExperience.report.summary.worse', {
    defaultMessage: 'worse',
  }),
  unchanged: i18n.translate('xpack.digitalExperience.report.summary.unchanged', {
    defaultMessage: 'unchanged',
  }),
  neutral: '',
  unknown: '',
};

const formatChange = ({ change, changeUnit, direction }: ScorecardMeasure): string => {
  const label = DIRECTION_LABELS[direction];
  if (change === null) {
    // e.g. errors rising from zero: no percentage, but still worse.
    return label ? ` (${label})` : '';
  }
  const suffix = changeUnit === 'percentagePoints' ? ' pp' : '%';
  const amount = Math.abs(change * 100).toFixed(1);
  const signed =
    Number(amount) === 0 ? `0.0${suffix}` : `${change > 0 ? '+' : '−'}${amount}${suffix}`;
  return label ? ` (${signed}, ${label})` : ` (${signed})`;
};

const formatDay = (timestamp: number, timeZone: string): string =>
  moment.tz(timestamp, timeZone).format('YYYY-MM-DD');

const formatPeriod = ({ start, end }: ScorecardPeriod, timeZone: string): string => {
  const startDay = formatDay(start, timeZone);
  // Periods are half-open `[start, end)`, so step back 1 ms to display the inclusive last day.
  const endDay = formatDay(Math.max(start, end - 1), timeZone);
  return startDay === endDay ? startDay : `${startDay} – ${endDay}`;
};

// Intraword underscores (e.g. `checkout_web`) aren't emphasis in GFM, so leave them unescaped for
// the email connector's plain-text part.
const MARKDOWN_SPECIAL_CHARS = /[\\*~`[\]()!<>]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;

const escapeMarkdown = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').replace(MARKDOWN_SPECIAL_CHARS, '\\$&');

/** The scorecard as email Markdown: a line per measure with its change. */
export const buildScorecardSummary = (
  { serviceName, environment, period, previousPeriod, sections }: ScorecardReport,
  timeZone = 'UTC'
): string => {
  const safeServiceName = escapeMarkdown(serviceName);
  const environmentLabel =
    environment && environment !== ENVIRONMENT_ALL_VALUE
      ? escapeMarkdown(getEnvironmentLabel(environment))
      : undefined;
  const title = environmentLabel
    ? i18n.translate('xpack.digitalExperience.report.summary.titleWithEnvironment', {
        defaultMessage: 'Digital Experience scorecard: {serviceName} ({environment})',
        values: { serviceName: safeServiceName, environment: environmentLabel },
      })
    : i18n.translate('xpack.digitalExperience.report.summary.title', {
        defaultMessage: 'Digital Experience scorecard: {serviceName}',
        values: { serviceName: safeServiceName },
      });
  const periods = i18n.translate('xpack.digitalExperience.report.summary.periods', {
    defaultMessage: '{period}, compared with {previousPeriod}',
    values: {
      period: formatPeriod(period, timeZone),
      previousPeriod: formatPeriod(previousPeriod, timeZone),
    },
  });

  const body = sections.map(({ title: sectionTitle, measures }) =>
    [
      `**${sectionTitle}**`,
      ...measures.map(
        (measure) =>
          `- ${measure.label}: ${formatValue(measure.value, measure.unit)}${formatChange(measure)}`
      ),
    ].join('\n')
  );

  return [`**${title}**`, periods, ...body].join('\n\n');
};
