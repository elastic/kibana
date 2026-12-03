/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PDFDocument } from 'pdf-lib';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ExecutionError } from '@kbn/workflows/server';
import type { ScorecardReport } from '../../common/types/scorecard';
import { asDrawn, contentOfPage } from '../lib/report/pdf/pdf_test_helpers';
import { renderScorecardPdfStepDefinition } from './render_scorecard_pdf_step';

const REPORT: ScorecardReport = {
  serviceName: 'shop/web app',
  environment: 'production',
  environments: ['production'],
  period: { start: Date.UTC(2026, 10, 13), end: Date.UTC(2026, 10, 20) },
  previousPeriod: { start: Date.UTC(2026, 10, 6), end: Date.UTC(2026, 10, 13) },
  baselinePeriod: { start: Date.UTC(2026, 9, 9), end: Date.UTC(2026, 10, 6) },
  coreWebVitals: {
    current: { status: 'passed', failing: [] },
    previous: { status: 'passed', failing: [] },
  },
  generatedAt: Date.UTC(2026, 10, 20, 8),
  worstPages: [],
  sections: [
    {
      id: 'traffic',
      title: 'Traffic',
      measures: [
        {
          id: 'sessions',
          label: 'Sessions',
          unit: 'count',
          value: 1200,
          previous: 1000,
          change: 0.2,
          changeUnit: 'relative',
          direction: 'neutral',
          baseline: 1100,
          baselineChange: 0.09,
          sampleCount: null,
          rating: null,
          ratings: null,
        },
      ],
    },
  ],
};

const WORST_PAGE = {
  page: '/products/{slug}',
  pageLoads: 40,
  lcpP75Ms: 4000,
  inpP75Ms: 100,
  clsP75: 0.01,
  failing: ['lcp' as const],
  jsErrors: null,
};

const run = (input: unknown) => {
  const definition = renderScorecardPdfStepDefinition();
  return definition.handler({
    input,
    logger: loggingSystemMock.createLogger(),
  } as unknown as Parameters<typeof definition.handler>[0]);
};

describe('digital-experience.renderScorecardPdf', () => {
  it('renders the report as a base64 PDF shaped as an email attachment', async () => {
    const result = await run({ report: REPORT });

    expect(result).toEqual({
      output: {
        filename: 'digital-experience-scorecard-shop_web_app-2026-11-20.pdf',
        content: expect.any(String),
        contentType: 'application/pdf',
        encoding: 'base64',
      },
    });
    const { content } = (result as { output: { content: string } }).output;
    const document = await PDFDocument.load(Buffer.from(content, 'base64'));
    expect(document.getTitle()).toBe('shop/web app scorecard');
  });

  it('rejects an input that is not a scorecard report', async () => {
    const result = await run({ report: { serviceName: 'shop' } });

    expect(result).toEqual({ error: expect.any(ExecutionError) });
  });

  describe('rejects a report that would not draw', () => {
    const withMeasure = (overrides: Record<string, unknown>) => ({
      ...REPORT,
      sections: REPORT.sections.map((section) => ({
        ...section,
        measures: section.measures.map((measure) => ({ ...measure, ...overrides })),
      })),
    });

    it.each([
      [
        'a share of the samples above one',
        withMeasure({ ratings: { good: 5, needsImprovement: 0, poor: 0 } }),
      ],
      ['a date that is no date', { ...REPORT, generatedAt: 1e20 }],
      ['a period that starts before 1970', { ...REPORT, period: { start: -1, end: 1000 } }],
      ['a label of thousands of characters', withMeasure({ label: 'x'.repeat(10000) })],
      [
        'more worst pages than there are rows for',
        { ...REPORT, worstPages: Array.from({ length: 6 }, () => WORST_PAGE) },
      ],
      [
        'a page that is not a route',
        { ...REPORT, worstPages: [{ ...WORST_PAGE, page: 'x'.repeat(600) }] },
      ],
    ])('%s, with a ValidationError instead of a failed render', async (_name, report) => {
      const result = await run({ report });

      expect(result).toEqual({
        error: expect.objectContaining({ type: 'ValidationError' }),
      });
    });
  });

  it('rejects a time zone that does not exist', async () => {
    const result = await run({ report: REPORT, time_zone: 'Mars/Olympus' });

    expect(result).toEqual({
      error: expect.objectContaining({
        type: 'ValidationError',
        message: 'Unknown time zone: Mars/Olympus',
      }),
    });
  });

  it('writes the periods in the time zone of the input', async () => {
    const midnightInNewYork = {
      ...REPORT,
      period: { start: Date.UTC(2026, 10, 13, 5), end: Date.UTC(2026, 10, 20, 5) },
    };

    const result = await run({ report: midnightInNewYork, time_zone: 'America/New_York' });

    const { content } = (result as { output: { content: string } }).output;
    const text = await contentOfPage(Buffer.from(content, 'base64'), 0);
    expect(text).toContain(asDrawn('Period: 2026-11-13 - 2026-11-19 (America/New_York)'));
  });
});
