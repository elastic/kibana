/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  CoreWebVitalsAssessment,
  MeasureUnit,
  ScorecardMeasure,
  ScorecardPeriod,
  ScorecardReport,
  ScorecardSection,
  ScorecardVerdict,
  ScorecardWorstPage,
} from '../../../common/types/scorecard';
import type { PdfReport, PdfRow, PdfTable, PdfTone } from './pdf/report_pdf';
import { formatUtcDateTime, PDF_CONTENT_WIDTH, renderReportPdf } from './pdf/report_pdf';
import { describeCoreWebVitalsAssessment } from './scorecard_summary';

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

const NO_VALUE = '-';

const formatPeriod = ({ start, end }: ScorecardPeriod): string =>
  `${formatUtcDateTime(start)} - ${formatUtcDateTime(end)}`;

const formatDuration = (milliseconds: number): string =>
  milliseconds < 1000 ? `${Math.round(milliseconds)} ms` : `${(milliseconds / 1000).toFixed(2)} s`;

export const formatMeasureValue = (unit: MeasureUnit, value: number | null): string => {
  if (value === null) {
    return NO_VALUE;
  }
  switch (unit) {
    case 'count':
      return Math.round(value).toLocaleString('en-US');
    case 'ms':
      return formatDuration(value);
    case 'score':
      return value.toFixed(3);
    case 'rate':
      return value.toFixed(2);
    case 'ratio':
      return `${(value * 100).toFixed(1)}%`;
  }
};

export const formatChange = ({ change, changeUnit, value, previous }: ScorecardMeasure): string => {
  if (change !== null) {
    // A share's change is the difference of both shares, shown in percentage points.
    const suffix = changeUnit === 'percentagePoints' ? ' pp' : '%';
    const percent = (change * 100).toFixed(1);
    if (Number(percent) === 0) {
      return `0.0${suffix}`;
    }
    return `${change > 0 ? '+' : ''}${percent}${suffix}`;
  }
  if (value === null || previous === null) {
    return NO_VALUE;
  }
  return value === previous
    ? '0.0%'
    : i18n.translate('xpack.digitalExperience.report.scorecard.newValue', {
        defaultMessage: 'new',
      });
};

const SECTION_COLUMNS = [
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.measure', {
      defaultMessage: 'Measure',
    }),
    align: 'left',
    offset: 8,
    maxWidth: 270,
  },
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.thisPeriod', {
      defaultMessage: 'This period',
    }),
    align: 'right',
    offset: 340,
  },
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.previous', {
      defaultMessage: 'Previous',
    }),
    align: 'right',
    offset: 420,
  },
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.change', {
      defaultMessage: 'Change',
    }),
    align: 'right',
    offset: PDF_CONTENT_WIDTH - 8,
  },
] as const;

const toMeasureRow = (measure: ScorecardMeasure): PdfRow => {
  const { ratings } = measure;
  return {
    cells: [
      { text: measure.label },
      {
        text: formatMeasureValue(measure.unit, measure.value),
        bold: true,
        tone: measure.rating ?? 'text',
      },
      { text: formatMeasureValue(measure.unit, measure.previous), tone: 'subdued' },
      { text: formatChange(measure), tone: DIRECTION_TONE[measure.direction] },
    ],
    ...(ratings
      ? {
          shares: {
            ...ratings,
            label: i18n.translate('xpack.digitalExperience.report.scorecard.ratingShares', {
              defaultMessage: '{good}% good, {needsImprovement}% needs improvement, {poor}% poor',
              values: {
                good: Math.round(ratings.good * 100),
                needsImprovement: Math.round(ratings.needsImprovement * 100),
                poor: Math.round(ratings.poor * 100),
              },
            }),
          },
        }
      : {}),
  };
};

const toSectionTable = ({ title, measures }: ScorecardSection): PdfTable => ({
  title,
  columns: [...SECTION_COLUMNS],
  rows: measures.map(toMeasureRow),
});

const WORST_PAGES_COLUMNS = [
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.page', {
      defaultMessage: 'Page',
    }),
    align: 'left',
    offset: 8,
    maxWidth: 220,
  },
  {
    heading: i18n.translate('xpack.digitalExperience.report.scorecard.pageLoads', {
      defaultMessage: 'Page loads',
    }),
    align: 'right',
    offset: 290,
  },
  { heading: 'LCP', align: 'right', offset: 355 },
  { heading: 'INP', align: 'right', offset: 420 },
  { heading: 'CLS', align: 'right', offset: PDF_CONTENT_WIDTH - 8 },
] as const;

const toWorstPagesTable = (worstPages: ScorecardWorstPage[]): PdfTable => {
  // A vital that is not good stands out, so what to fix on a page is visible at a glance.
  const vitalCell = (
    page: ScorecardWorstPage,
    vital: ScorecardWorstPage['failing'][number],
    text: string
  ) => (page.failing.includes(vital) ? { text, bold: true, tone: 'poor' as const } : { text });

  return {
    title: i18n.translate('xpack.digitalExperience.report.scorecard.worstPagesTitle', {
      defaultMessage: 'Pages failing Core Web Vitals',
    }),
    columns: [...WORST_PAGES_COLUMNS],
    // At most a few rows: keep the table on one page instead of splitting them.
    keepTogether: true,
    rows: worstPages.map((page) => ({
      cells: [
        { text: page.page },
        { text: formatMeasureValue('count', page.pageLoads) },
        vitalCell(page, 'lcp', formatMeasureValue('ms', page.lcpP75Ms)),
        vitalCell(page, 'inp', formatMeasureValue('ms', page.inpP75Ms)),
        vitalCell(page, 'cls', formatMeasureValue('score', page.clsP75)),
      ],
    })),
  };
};

const toPdfReport = (report: ScorecardReport): PdfReport => {
  const { serviceName, environment, period, previousPeriod, coreWebVitals, worstPages } = report;
  const { title, details } = describeCoreWebVitalsAssessment(coreWebVitals);
  return {
    documentTitle: `${serviceName} scorecard`,
    title: i18n.translate('xpack.digitalExperience.report.scorecard.title', {
      defaultMessage: 'Digital Experience scorecard',
    }),
    subject: serviceName,
    scope: [
      {
        text:
          environment ??
          i18n.translate('xpack.digitalExperience.report.scorecard.allEnvironments', {
            defaultMessage: 'All environments',
          }),
        emphasis: true,
      },
      {
        text: i18n.translate('xpack.digitalExperience.report.scorecard.period', {
          defaultMessage: 'Period: {period}',
          values: { period: formatPeriod(period) },
        }),
      },
      {
        text: i18n.translate('xpack.digitalExperience.report.scorecard.previousPeriod', {
          defaultMessage: 'Compared with: {period}',
          values: { period: formatPeriod(previousPeriod) },
        }),
      },
    ],
    callout: { tone: ASSESSMENT_TONE[coreWebVitals.current.status], title, details },
    tables: [
      ...report.sections.map(toSectionTable),
      ...(worstPages.length > 0 ? [toWorstPagesTable(worstPages)] : []),
    ],
    footer: i18n.translate('xpack.digitalExperience.report.scorecard.generated', {
      defaultMessage: 'Generated {date}',
      values: { date: formatUtcDateTime(report.generatedAt) },
    }),
    generatedAt: report.generatedAt,
  };
};

/** Renders the scorecard as a PDF: a header with the period, a table per section and the worst pages. */
export const renderScorecardPdf = (report: ScorecardReport): Promise<Uint8Array> =>
  renderReportPdf(toPdfReport(report));
