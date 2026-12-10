/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE, getEnvironmentLabel } from '@kbn/apm-types';
import { i18n } from '@kbn/i18n';
import type { VitalRating } from '../../../common/core_web_vitals';
import { describeOverviewFilters } from '../../../common/describe_overview_filters';
import type { OverviewFilters } from '../../../common/overview_filters';
import type {
  AssessedCoreWebVital,
  CoreWebVitalsAssessment,
  ScorecardMeasure,
  ScorecardReport,
  ScorecardSection,
  ScorecardVerdict,
  ScorecardWorstPage,
} from '../../../common/types/scorecard';
import {
  escapeMarkdown,
  escapeTableCell,
  markdownCallout,
  markdownCode,
  markdownHeading,
  markdownLink,
  markdownTable,
  TONE_MARKERS,
} from './markdown';
import { formatMeasureValue, formatReportPeriod, formatSignedDelta, noValue } from './format';

const NO_VALUE = noValue();

const formatGoodShare = (share: number): string => {
  const rounded = (share * 100).toFixed(1);
  return `${rounded.endsWith('.0') ? rounded.slice(0, -2) : rounded}%`;
};

export const DIRECTION_LABELS: Record<ScorecardVerdict, string> = {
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
export const VERDICT_MARKERS: Partial<Record<ScorecardVerdict, string>> = {
  better: TONE_MARKERS.good,
  worse: TONE_MARKERS.poor,
};

const RATING_MARKERS: Record<VitalRating, string> = TONE_MARKERS;

export const ASSESSMENT_MARKERS: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: '✅',
  failed: '❌',
  notAssessed: '⚪',
};

export const SECTION_MARKERS: Record<ScorecardSection['id'], string> = {
  traffic: '📈',
  webVitals: '⚡',
};

export const WORST_PAGES_MARKER = '🐢';

export const RATING_LABELS: Record<VitalRating, string> = {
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

export const ASSESSED_VITAL_LABELS: Record<AssessedCoreWebVital, string> = {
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

export const WORST_PAGES_TITLE = i18n.translate(
  'xpack.digitalExperience.report.summary.worstPagesTitle',
  {
    defaultMessage: 'Pages failing Core Web Vitals',
  }
);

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
  return markdownCallout({
    marker: ASSESSMENT_MARKERS[coreWebVitals.current.status],
    title,
    details,
  });
};

const formatHighlightItem = (measure: ScorecardMeasure): string => {
  const value = formatMeasureValue(measure.unit, measure.value);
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
    isWebVitals
      ? [
          escapeTableCell(measure.label),
          formatMeasureValue(measure.unit, measure.value),
          measure.rating
            ? `${RATING_MARKERS[measure.rating]} ${RATING_LABELS[measure.rating]}`
            : NO_VALUE,
          measure.ratings ? formatGoodShare(measure.ratings.good) : NO_VALUE,
          formatMeasureValue(measure.unit, measure.previous),
          formatChangeCell(measure),
        ]
      : [
          escapeTableCell(measure.label),
          formatMeasureValue(measure.unit, measure.value),
          formatMeasureValue(measure.unit, measure.previous),
          formatChangeCell(measure),
        ]
  );

  return [markdownHeading(3, title, SECTION_MARKERS[id]), '', markdownTable(headers, rows)].join(
    '\n'
  );
};

const formatWorstPagesTable = (
  worstPages: ScorecardWorstPage[],
  pageLinks?: ReadonlyMap<string, string>
): string => {
  const headers = Object.values(WORST_PAGES_COLUMNS);
  // The vitals that are not good stand out, so what to fix on a page is visible at a glance.
  const vitalCell = (page: ScorecardWorstPage, vital: ScorecardWorstPage['failing'][number]) => {
    const value =
      vital === 'lcp'
        ? formatMeasureValue('ms', page.lcpP75Ms)
        : vital === 'inp'
          ? formatMeasureValue('ms', page.inpP75Ms)
          : formatMeasureValue('score', page.clsP75);
    return page.failing.includes(vital) ? `**${value}**` : value;
  };
  const rows = worstPages.map((page) => [
    pageLinks?.has(page.page)
      ? markdownLink(markdownCode(page.page), pageLinks.get(page.page) ?? '')
      : markdownCode(page.page),
    page.pageLoads.toLocaleString('en-US'),
    vitalCell(page, 'lcp'),
    vitalCell(page, 'inp'),
    vitalCell(page, 'cls'),
  ]);
  return [
    markdownHeading(3, WORST_PAGES_TITLE, WORST_PAGES_MARKER),
    '',
    markdownTable(headers, rows),
  ].join('\n');
};

/**
 * The title, the periods and the filters of a scorecard: what its email and its chat messages open
 * with. `escapeText` makes the names the user chose, like the application, safe for the markup.
 */
export const describeScorecardHeading = (
  { serviceName, environment, period, previousPeriod }: ScorecardReport,
  timeZone: string,
  scope: { filters?: OverviewFilters; kuery?: string } | undefined,
  escapeText: (text: string) => string
): { title: string; periods: string; filtersLine?: string } => {
  const safeServiceName = escapeText(serviceName);
  const environmentLabel =
    environment && environment !== ENVIRONMENT_ALL_VALUE
      ? escapeText(getEnvironmentLabel(environment))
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
      period: formatReportPeriod(period, timeZone),
      previousPeriod: formatReportPeriod(previousPeriod, timeZone),
    },
  });

  const activeFilters = describeOverviewFilters(scope?.filters, scope?.kuery);
  const filtersLine =
    activeFilters.length > 0
      ? i18n.translate('xpack.digitalExperience.report.summary.filters', {
          defaultMessage: 'Filters: {filters}',
          values: { filters: activeFilters.map(escapeText).join(' · ') },
        })
      : undefined;

  return { title, periods, ...(filtersLine ? { filtersLine } : {}) };
};

/** The text of the link that opens the scheduled report, to scope, change or stop it. */
export const MANAGE_REPORT_LABEL = i18n.translate(
  'xpack.digitalExperience.report.summary.manageReport',
  { defaultMessage: 'Customize or stop this report' }
);

/** The text of the link to the live scorecard. */
export const VIEW_IN_KIBANA_LABEL = i18n.translate(
  'xpack.digitalExperience.report.summary.viewInKibana',
  { defaultMessage: 'View full scorecard in Kibana' }
);

/** The scorecard as email Markdown: CWV verdict, highlights, tables, and optional Kibana link. */
export const buildScorecardSummary = (
  report: ScorecardReport,
  timeZone = 'UTC',
  scorecardUrl?: string,
  scope?: { filters?: OverviewFilters; kuery?: string },
  /** The scorecard of each worst page, by page, which its row links to. */
  pageLinks?: ReadonlyMap<string, string>,
  /** Where to customize or stop the scheduled report that sends this summary. */
  manageUrl?: string
): string => {
  const { coreWebVitals, sections, worstPages } = report;
  const { title, periods, filtersLine } = describeScorecardHeading(
    report,
    timeZone,
    scope,
    escapeMarkdown
  );

  const highlights = formatHighlights(sections);
  const viewLink = scorecardUrl ? markdownLink(VIEW_IN_KIBANA_LABEL, scorecardUrl) : undefined;
  const manageLink = manageUrl ? markdownLink(MANAGE_REPORT_LABEL, manageUrl) : undefined;

  return [
    markdownHeading(2, title),
    periods,
    ...(filtersLine ? [filtersLine] : []),
    formatAssessment(coreWebVitals),
    ...(highlights ? [highlights] : []),
    ...sections.map(formatSectionTable),
    ...(worstPages.length > 0 ? [formatWorstPagesTable(worstPages, pageLinks)] : []),
    ...(viewLink ? [viewLink] : []),
    ...(manageLink ? [manageLink] : []),
  ].join('\n\n');
};
