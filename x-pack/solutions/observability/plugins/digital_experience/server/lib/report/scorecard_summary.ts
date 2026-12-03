/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment-timezone';
import { ENVIRONMENT_ALL_VALUE, getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import type { VitalRating } from '../../../common/core_web_vitals';
import { describeOverviewFilters } from '../../../common/describe_overview_filters';
import type { OverviewFilters } from '../../../common/overview_filters';
import type {
  AssessedCoreWebVital,
  CoreWebVitalsAssessment,
  MeasureUnit,
  ScorecardMeasure,
  ScorecardPeriod,
  ScorecardReport,
  ScorecardSection,
  ScorecardVerdict,
  ScorecardWorstPage,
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

const formatGoodShare = (share: number): string => {
  const rounded = (share * 100).toFixed(1);
  return `${rounded.endsWith('.0') ? rounded.slice(0, -2) : rounded}%`;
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

// Status markers read in the HTML the email connector renders and in the plain-text part alike.
const VERDICT_MARKERS: Partial<Record<ScorecardVerdict, string>> = { better: '🟢', worse: '🔴' };

const RATING_MARKERS: Record<VitalRating, string> = {
  good: '🟢',
  needsImprovement: '🟡',
  poor: '🔴',
};

const ASSESSMENT_MARKERS: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: '✅',
  failed: '❌',
  notAssessed: '⚪',
};

const SECTION_MARKERS: Record<ScorecardSection['id'], string> = {
  traffic: '📈',
  webVitals: '⚡',
};

const WORST_PAGES_MARKER = '🐢';

const RATING_LABELS: Record<VitalRating, string> = {
  good: i18n.translate('xpack.digitalExperience.report.summary.ratingGood', {
    defaultMessage: 'Good',
  }),
  needsImprovement: i18n.translate(
    'xpack.digitalExperience.report.summary.ratingNeedsImprovement',
    {
      defaultMessage: 'Needs improvement',
    }
  ),
  poor: i18n.translate('xpack.digitalExperience.report.summary.ratingPoor', {
    defaultMessage: 'Poor',
  }),
};

const ASSESSED_VITAL_LABELS: Record<AssessedCoreWebVital, string> = {
  lcp: i18n.translate('xpack.digitalExperience.report.summary.lcpLabel', {
    defaultMessage: 'LCP',
  }),
  inp: i18n.translate('xpack.digitalExperience.report.summary.inpLabel', {
    defaultMessage: 'INP',
  }),
  cls: i18n.translate('xpack.digitalExperience.report.summary.clsLabel', {
    defaultMessage: 'CLS',
  }),
};

const ASSESSMENT_TITLES: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: i18n.translate('xpack.digitalExperience.report.summary.assessmentPassed', {
    defaultMessage: 'Passes the Core Web Vitals assessment.',
  }),
  failed: i18n.translate('xpack.digitalExperience.report.summary.assessmentFailed', {
    defaultMessage: 'Fails the Core Web Vitals assessment.',
  }),
  notAssessed: i18n.translate('xpack.digitalExperience.report.summary.assessmentNotAssessed', {
    defaultMessage: 'Not enough samples to assess the Core Web Vitals.',
  }),
};

const ASSESSMENT_RESULTS: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: i18n.translate('xpack.digitalExperience.report.summary.assessmentPassedResult', {
    defaultMessage: 'passed',
  }),
  failed: i18n.translate('xpack.digitalExperience.report.summary.assessmentFailedResult', {
    defaultMessage: 'failed',
  }),
  notAssessed: i18n.translate(
    'xpack.digitalExperience.report.summary.assessmentNotAssessedResult',
    { defaultMessage: 'not assessed' }
  ),
};

const COLUMN_LABELS = {
  measure: i18n.translate('xpack.digitalExperience.report.summary.measureColumn', {
    defaultMessage: 'Measure',
  }),
  value: i18n.translate('xpack.digitalExperience.report.summary.valueColumn', {
    defaultMessage: 'This period',
  }),
  rating: i18n.translate('xpack.digitalExperience.report.summary.ratingColumn', {
    defaultMessage: 'Rating',
  }),
  good: i18n.translate('xpack.digitalExperience.report.summary.goodColumn', {
    defaultMessage: 'Good samples',
  }),
  previous: i18n.translate('xpack.digitalExperience.report.summary.previousColumn', {
    defaultMessage: 'Previous',
  }),
  change: i18n.translate('xpack.digitalExperience.report.summary.changeColumn', {
    defaultMessage: 'Change',
  }),
};

const WORST_PAGES_TITLE = i18n.translate('xpack.digitalExperience.report.summary.worstPagesTitle', {
  defaultMessage: 'Pages failing Core Web Vitals',
});

const WORST_PAGES_COLUMNS = {
  page: i18n.translate('xpack.digitalExperience.report.summary.pageColumn', {
    defaultMessage: 'Page',
  }),
  pageLoads: i18n.translate('xpack.digitalExperience.report.summary.pageLoadsColumn', {
    defaultMessage: 'Page loads',
  }),
  lcp: ASSESSED_VITAL_LABELS.lcp,
  inp: ASSESSED_VITAL_LABELS.inp,
  cls: ASSESSED_VITAL_LABELS.cls,
};

const formatSignedDelta = (change: number, changeUnit: ScorecardMeasure['changeUnit']): string => {
  const suffix = changeUnit === 'percentagePoints' ? ' pp' : '%';
  const amount = Math.abs(change * 100).toFixed(1);
  return Number(amount) === 0 ? `0.0${suffix}` : `${change > 0 ? '+' : '−'}${amount}${suffix}`;
};

const formatChangeCell = ({ change, changeUnit, direction }: ScorecardMeasure): string => {
  const label = DIRECTION_LABELS[direction];
  let text: string;
  if (change === null) {
    // e.g. errors rising from zero: no percentage, but still worse.
    text = label || NO_VALUE;
  } else {
    const signed = formatSignedDelta(change, changeUnit);
    text = label ? `${signed} (${label})` : signed;
  }
  if (text === NO_VALUE) {
    return text;
  }
  const marker = VERDICT_MARKERS[direction];
  const emphasized = direction === 'worse' ? `**${text}**` : text;
  return marker ? `${marker} ${emphasized}` : emphasized;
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
// the email connector's plain-text part. Escape `|` as well so table cells stay intact.
const MARKDOWN_SPECIAL_CHARS = /[\\*~`[\]()!<>|]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu;

const escapeMarkdown = (value: string): string =>
  value.replace(/[\r\n]+/g, ' ').replace(MARKDOWN_SPECIAL_CHARS, '\\$&');

// Trusted i18n labels (like "Page load time (p75)") keep parentheses unescaped for plain-text
// email readability, while still stripping line breaks and escaping table column separators.
const escapeTableCell = (value: string): string =>
  value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|');

// Parentheses and whitespace break Markdown `[text](url)` syntax even when percent-encoded earlier.
const escapeMarkdownUrl = (url: string): string =>
  url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');

/** The assessment as a title and its details: the vitals that fail and the previous period's result. */
export const describeCoreWebVitalsAssessment = ({
  current,
  previous,
}: ScorecardReport['coreWebVitals']): { title: string; details: string } => ({
  title: ASSESSMENT_TITLES[current.status],
  details: [
    ...(current.failing.length > 0
      ? [
          i18n.translate('xpack.digitalExperience.report.summary.assessmentFailing', {
            defaultMessage: 'Not good at the 75th percentile: {vitals}.',
            values: {
              vitals: current.failing.map((vital) => ASSESSED_VITAL_LABELS[vital]).join(', '),
            },
          }),
        ]
      : []),
    i18n.translate('xpack.digitalExperience.report.summary.assessmentPrevious', {
      defaultMessage: 'Previous period: {result}.',
      values: { result: ASSESSMENT_RESULTS[previous.status] },
    }),
  ].join(' '),
});

const formatAssessment = (coreWebVitals: ScorecardReport['coreWebVitals']): string => {
  const { title, details } = describeCoreWebVitalsAssessment(coreWebVitals);
  return `> ${ASSESSMENT_MARKERS[coreWebVitals.current.status]} **${title}** ${details}`;
};

const formatHighlightItem = (measure: ScorecardMeasure): string => {
  const value = formatValue(measure.value, measure.unit);
  const label = measure.label.replace(/[\r\n]+/g, ' ');
  if (measure.change === null) {
    return `${label}: ${value}`;
  }
  return `${label}: ${value} (${formatSignedDelta(measure.change, measure.changeUnit)})`;
};

const formatHighlights = (sections: ScorecardSection[]): string | undefined => {
  const measures = sections.flatMap(({ measures: sectionMeasures }) => sectionMeasures);
  const worse = measures.filter(({ direction }) => direction === 'worse');
  const better = measures.filter(({ direction }) => direction === 'better');

  const lines: string[] = [];
  if (worse.length > 0) {
    const label = i18n.translate('xpack.digitalExperience.report.summary.needsAttentionLabel', {
      defaultMessage: 'Needs attention:',
    });
    lines.push(
      `${VERDICT_MARKERS.worse} **${label}** ${worse.map(formatHighlightItem).join(' · ')}`
    );
  }
  if (better.length > 0) {
    const label = i18n.translate('xpack.digitalExperience.report.summary.improvedLabel', {
      defaultMessage: 'Improved:',
    });
    lines.push(
      `${VERDICT_MARKERS.better} **${label}** ${better.map(formatHighlightItem).join(' · ')}`
    );
  }
  return lines.length > 0 ? lines.join('\n\n') : undefined;
};

const formatRow = (cells: string[]): string => `| ${cells.join(' | ')} |`;

const formatSectionTable = ({ id, title, measures }: ScorecardSection): string => {
  const isWebVitals = id === 'webVitals';
  const headers = isWebVitals
    ? [
        COLUMN_LABELS.measure,
        COLUMN_LABELS.value,
        COLUMN_LABELS.rating,
        COLUMN_LABELS.good,
        COLUMN_LABELS.previous,
        COLUMN_LABELS.change,
      ]
    : [COLUMN_LABELS.measure, COLUMN_LABELS.value, COLUMN_LABELS.previous, COLUMN_LABELS.change];

  const rows = measures.map((measure) =>
    formatRow(
      isWebVitals
        ? [
            escapeTableCell(measure.label),
            formatValue(measure.value, measure.unit),
            measure.rating
              ? `${RATING_MARKERS[measure.rating]} ${RATING_LABELS[measure.rating]}`
              : NO_VALUE,
            measure.ratings ? formatGoodShare(measure.ratings.good) : NO_VALUE,
            formatValue(measure.previous, measure.unit),
            formatChangeCell(measure),
          ]
        : [
            escapeTableCell(measure.label),
            formatValue(measure.value, measure.unit),
            formatValue(measure.previous, measure.unit),
            formatChangeCell(measure),
          ]
    )
  );

  return [
    `### ${SECTION_MARKERS[id]} ${title.replace(/[\r\n]+/g, ' ')}`,
    '',
    formatRow(headers),
    formatRow(headers.map(() => '---')),
    ...rows,
  ].join('\n');
};

const formatWorstPagesTable = (worstPages: ScorecardWorstPage[]): string => {
  const headers = Object.values(WORST_PAGES_COLUMNS);
  // The vitals that are not good stand out, so what to fix on a page is visible at a glance.
  const vitalCell = (page: ScorecardWorstPage, vital: ScorecardWorstPage['failing'][number]) => {
    const value =
      vital === 'lcp'
        ? formatValue(page.lcpP75Ms, 'ms')
        : vital === 'inp'
          ? formatValue(page.inpP75Ms, 'ms')
          : formatValue(page.clsP75, 'score');
    return page.failing.includes(vital) ? `**${value}**` : value;
  };
  return [
    `### ${WORST_PAGES_MARKER} ${WORST_PAGES_TITLE}`,
    '',
    formatRow(headers),
    formatRow(headers.map(() => '---')),
    ...worstPages.map((page) =>
      formatRow([
        // Monospace, so a route like `/products/{slug}` reads as a path.
        `\`${page.page.replace(/[\r\n`]+/g, ' ').replace(/\|/g, '\\|')}\``,
        page.pageLoads.toLocaleString('en-US'),
        vitalCell(page, 'lcp'),
        vitalCell(page, 'inp'),
        vitalCell(page, 'cls'),
      ])
    ),
  ].join('\n');
};

/** The scorecard as email Markdown: CWV verdict, highlights, tables, and optional Kibana link. */
export const buildScorecardSummary = (
  {
    serviceName,
    environment,
    period,
    previousPeriod,
    coreWebVitals,
    sections,
    worstPages,
  }: ScorecardReport,
  timeZone = 'UTC',
  scorecardUrl?: string,
  scope?: { filters?: OverviewFilters; kuery?: string }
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

  const activeFilters = describeOverviewFilters(scope?.filters, scope?.kuery);
  const filtersLine =
    activeFilters.length > 0
      ? i18n.translate('xpack.digitalExperience.report.summary.filters', {
          defaultMessage: 'Filters: {filters}',
          values: { filters: activeFilters.map(escapeMarkdown).join(' · ') },
        })
      : undefined;

  const highlights = formatHighlights(sections);
  const viewLink = scorecardUrl
    ? `[${i18n.translate('xpack.digitalExperience.report.summary.viewInKibana', {
        defaultMessage: 'View full scorecard in Kibana',
      })}](${escapeMarkdownUrl(scorecardUrl)})`
    : undefined;

  return [
    `## ${title}`,
    periods,
    ...(filtersLine ? [filtersLine] : []),
    formatAssessment(coreWebVitals),
    ...(highlights ? [highlights] : []),
    ...sections.map(formatSectionTable),
    ...(worstPages.length > 0 ? [formatWorstPagesTable(worstPages)] : []),
    ...(viewLink ? [viewLink] : []),
  ].join('\n\n');
};
