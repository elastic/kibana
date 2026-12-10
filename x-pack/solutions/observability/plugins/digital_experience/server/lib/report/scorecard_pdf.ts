/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../../common/overview_filters';
import type {
  CoreWebVitalsAssessment,
  ScorecardMeasure,
  ScorecardReport,
  ScorecardSection,
  ScorecardVerdict,
  ScorecardWorstPage,
} from '../../../common/types/scorecard';
import { formatMeasureValue, formatReportPeriod, formatSignedDelta } from './format';
import type { PdfCell, PdfColumn, PdfReport, PdfRow, PdfTable, PdfTone } from './pdf/report_pdf';
import { formatUtcDateTime, PDF_CONTENT_WIDTH, renderReportPdf } from './pdf/report_pdf';

/*
 * The PDF is in English whatever the locale of Kibana. Its standard fonts only draw Latin-1, so in
 * a locale like ja-JP or zh-CN translated text would come out as "?". The labels of the report
 * data are translated when it is built, so the PDF names its measures by their id instead; a
 * measure it does not know keeps the label of the data. Embedding a Unicode font would lift this.
 */

const ASCII = { ascii: true } as const;

const SECTION_TITLES: Record<ScorecardSection['id'], string> = {
  traffic: 'Traffic and errors',
  webVitals: 'Core Web Vitals',
};

const MEASURE_LABELS: Record<string, string> = {
  sessions: 'Sessions',
  pageLoads: 'Page loads',
  errorFreeSessions: 'Error-free sessions',
  jsErrors: 'JavaScript errors',
  jsErrorsPer100: 'JavaScript errors per 100 page loads',
  failedRequests: 'Failed HTTP requests',
  requestLatency: 'HTTP request duration (average)',
  lcp: 'Largest Contentful Paint (p75)',
  inp: 'Interaction to Next Paint (p75)',
  cls: 'Cumulative Layout Shift (p75)',
  fcp: 'First Contentful Paint (p75)',
  ttfb: 'Time to First Byte (p75)',
};

/** The percentile the load time is of, which the label of the data names, like `Page load time (p75)`. */
const percentileOf = ({ label }: ScorecardMeasure): number =>
  Number(label.match(/\(p(\d+)\)/)?.[1] ?? DEFAULT_OVERVIEW_PERCENTILE);

const measureLabelOf = (measure: ScorecardMeasure): string =>
  measure.id === 'loadTime'
    ? `Page load time (p${percentileOf(measure)})`
    : (MEASURE_LABELS[measure.id] ?? measure.label);

const DIRECTION_TONE: Record<ScorecardVerdict, PdfTone> = {
  better: 'good',
  worse: 'poor',
  unchanged: 'subdued',
  neutral: 'text',
  unknown: 'subdued',
};

const ASSESSMENT_TONE: Record<CoreWebVitalsAssessment['status'], PdfTone> = {
  passed: 'good',
  failed: 'poor',
  notAssessed: 'subdued',
};

const ASSESSMENT_TITLES: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: 'Passes the Core Web Vitals assessment.',
  failed: 'Fails the Core Web Vitals assessment.',
  notAssessed: 'Not enough samples to assess the Core Web Vitals.',
};

const ASSESSMENT_RESULTS: Record<CoreWebVitalsAssessment['status'], string> = {
  passed: 'passed',
  failed: 'failed',
  notAssessed: 'not assessed',
};

const describeAssessment = ({ current, previous }: ScorecardReport['coreWebVitals']) => ({
  title: ASSESSMENT_TITLES[current.status],
  details: [
    ...(current.failing.length > 0
      ? [
          `Not good at the 75th percentile: ${current.failing
            .map((vital) => vital.toUpperCase())
            .join(', ')}.`,
        ]
      : []),
    `Previous period: ${ASSESSMENT_RESULTS[previous.status]}.`,
  ].join(' '),
});

/** The change of a measure: signed, or `new` for a value that rose from zero. */
export const formatChange = ({ change, changeUnit, value, previous }: ScorecardMeasure): string => {
  if (change !== null) {
    return formatSignedDelta(change, changeUnit, ASCII);
  }
  if (value === null || previous === null) {
    return '-';
  }
  return value === previous ? '0.0%' : 'new';
};

/** The columns of a section, with the baseline and the samples unless the report is `compact`. */
const sectionColumnsOf = (compact: boolean): PdfColumn[] =>
  compact
    ? [
        { heading: 'Measure', align: 'left', offset: 8, maxWidth: 270 },
        { heading: 'This period', align: 'right', offset: 340 },
        { heading: 'Previous', align: 'right', offset: 420 },
        { heading: 'Change', align: 'right', offset: PDF_CONTENT_WIDTH - 8 },
      ]
    : [
        { heading: 'Measure', align: 'left', offset: 8, maxWidth: 165 },
        { heading: 'This period', align: 'right', offset: 245 },
        { heading: 'Previous', align: 'right', offset: 310 },
        { heading: 'Change', align: 'right', offset: 375 },
        { heading: 'Last 4 periods', align: 'right', offset: 455 },
        { heading: 'Samples', align: 'right', offset: PDF_CONTENT_WIDTH - 8 },
      ];

const toMeasureRow = (measure: ScorecardMeasure, compact: boolean): PdfRow => {
  const ratings = compact ? null : measure.ratings;
  return {
    cells: [
      { text: measureLabelOf(measure) },
      {
        text: formatMeasureValue(measure.unit, measure.value, ASCII),
        bold: true,
        tone: measure.rating ?? 'text',
      },
      { text: formatMeasureValue(measure.unit, measure.previous, ASCII), tone: 'subdued' },
      { text: formatChange(measure), tone: DIRECTION_TONE[measure.direction] },
      ...(compact
        ? []
        : ([
            { text: formatMeasureValue(measure.unit, measure.baseline, ASCII), tone: 'subdued' },
            {
              // A count is its own sample, like on the scorecard page.
              text:
                measure.sampleCount === null
                  ? '-'
                  : formatMeasureValue('count', measure.sampleCount, ASCII),
              tone: 'subdued',
            },
          ] satisfies PdfCell[])),
    ],
    ...(ratings
      ? {
          shares: {
            ...ratings,
            label: `${Math.round(ratings.good * 100)}% good, ${Math.round(
              ratings.needsImprovement * 100
            )}% needs improvement, ${Math.round(ratings.poor * 100)}% poor`,
          },
        }
      : {}),
  };
};

const toSectionTable = ({ id, title, measures }: ScorecardSection, compact: boolean): PdfTable => ({
  title: SECTION_TITLES[id] ?? title,
  columns: sectionColumnsOf(compact),
  rows: measures.map((measure) => toMeasureRow(measure, compact)),
});

const WORST_PAGES_COLUMNS = [
  { heading: 'Page', align: 'left', offset: 8, maxWidth: 220 },
  { heading: 'Page loads', align: 'right', offset: 290 },
  { heading: 'LCP', align: 'right', offset: 355 },
  { heading: 'INP', align: 'right', offset: 420 },
  { heading: 'CLS', align: 'right', offset: PDF_CONTENT_WIDTH - 8 },
] as const;

const toWorstPagesTable = (
  worstPages: ScorecardWorstPage[],
  pageLinks: Readonly<Record<string, string>>
): PdfTable => {
  // A vital that is not good stands out, so what to fix on a page is visible at a glance.
  const vitalCell = (
    page: ScorecardWorstPage,
    vital: ScorecardWorstPage['failing'][number],
    text: string
  ) => (page.failing.includes(vital) ? { text, bold: true, tone: 'poor' as const } : { text });

  return {
    title: 'Pages failing Core Web Vitals',
    columns: [...WORST_PAGES_COLUMNS],
    // At most a few rows: keep the table on one page instead of splitting them.
    keepTogether: true,
    rows: worstPages.map((page) => ({
      cells: [
        // The scorecard of the page, in the scope of the report.
        { text: page.page, ...(pageLinks[page.page] ? { link: pageLinks[page.page] } : {}) },
        { text: formatMeasureValue('count', page.pageLoads, ASCII) },
        vitalCell(page, 'lcp', formatMeasureValue('ms', page.lcpP75Ms, ASCII)),
        vitalCell(page, 'inp', formatMeasureValue('ms', page.inpP75Ms, ASCII)),
        vitalCell(page, 'cls', formatMeasureValue('score', page.clsP75, ASCII)),
      ],
    })),
  };
};

/** The environment as the email names it, in English like the rest of the PDF. */
const environmentLabelOf = (environment?: string): string => {
  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return 'All environments';
  }
  return environment === ENVIRONMENT_NOT_DEFINED_VALUE ? 'Not defined' : environment;
};

const VIEW_IN_KIBANA = 'View in Kibana';

const toPdfReport = (
  report: ScorecardReport,
  timeZone: string,
  links: ScorecardLinks,
  compact: boolean
): PdfReport => {
  const { serviceName, environment, period, previousPeriod, coreWebVitals, worstPages } = report;
  const { title, details } = describeAssessment(coreWebVitals);
  return {
    documentTitle: `${serviceName} scorecard`,
    title: 'Digital Experience scorecard',
    subject: serviceName,
    scope: [
      {
        text: environmentLabelOf(environment),
        emphasis: true,
      },
      { text: `Period: ${formatReportPeriod(period, timeZone, ASCII)} (${timeZone})` },
      {
        text: `Compared with: ${formatReportPeriod(previousPeriod, timeZone, ASCII)}`,
      },
      ...(links.report ? [{ text: VIEW_IN_KIBANA, link: links.report }] : []),
    ],
    callout: { tone: ASSESSMENT_TONE[coreWebVitals.current.status], title, details },
    tables: [
      ...report.sections.map((section) => toSectionTable(section, compact)),
      ...(worstPages.length > 0 && !compact
        ? [toWorstPagesTable(worstPages, links.pages ?? {})]
        : []),
    ],
    footer: `Generated ${formatUtcDateTime(report.generatedAt)}`,
    generatedAt: report.generatedAt,
  };
};

/** Where the PDF links to in Kibana: the live scorecard, and the scorecard of a worst page by its page. */
export interface ScorecardLinks {
  report?: string;
  pages?: Readonly<Record<string, string>>;
}

/**
 * Renders the scorecard as a PDF: a header with the period and a link to the live scorecard, a
 * table per section with its baseline and samples, and the worst pages, each linked to its
 * scorecard. The days of the periods are those of `timeZone`, like the days of the email.
 * `compact` is the smallest version, for a delivery that has a size limit: no worst pages, no
 * baselines, samples or shares of ratings.
 */
export const renderScorecardPdf = (
  report: ScorecardReport,
  {
    timeZone = 'UTC',
    links = {},
    compact = false,
  }: { timeZone?: string; links?: ScorecardLinks; compact?: boolean } = {}
): Promise<Uint8Array> => renderReportPdf(toPdfReport(report, timeZone, links, compact));
