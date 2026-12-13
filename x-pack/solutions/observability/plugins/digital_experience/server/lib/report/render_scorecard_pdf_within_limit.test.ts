/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScorecardReport } from '../../../common/types/scorecard';
import { contentOfPage, asDrawn } from './pdf/pdf_test_helpers';
import { MAX_PDF_BYTES } from '../../../common/report_link';
import { renderScorecardPdfWithinLimit } from './render_scorecard_pdf_within_limit';
import { renderScorecardPdf } from './scorecard_pdf';

const REPORT: ScorecardReport = {
  serviceName: 'shop',
  environments: [],
  period: { start: Date.UTC(2026, 10, 9), end: Date.UTC(2026, 10, 16) },
  previousPeriod: { start: Date.UTC(2026, 10, 2), end: Date.UTC(2026, 10, 9) },
  baselinePeriod: { start: Date.UTC(2026, 9, 12), end: Date.UTC(2026, 10, 9) },
  coreWebVitals: {
    current: { status: 'failed', failing: ['lcp'] },
    previous: { status: 'passed', failing: [] },
  },
  generatedAt: Date.UTC(2026, 10, 16, 8),
  worstPages: Array.from({ length: 5 }, (_, index) => ({
    page: `/page-${index}`,
    pageLoads: 100,
    lcpP75Ms: 4000,
    inpP75Ms: 100,
    clsP75: 0.01,
    failing: ['lcp' as const],
    jsErrors: null,
  })),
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

describe('renderScorecardPdfWithinLimit', () => {
  it('stays far below the 3 MB limit for the largest report the schema takes', async () => {
    const measures = Array.from({ length: 50 }, (_, index) => ({
      ...REPORT.sections[0].measures[0],
      id: `measure-${index}`,
      label: `Measure ${index}`.padEnd(256, 'x'),
    }));
    const largest: ScorecardReport = {
      ...REPORT,
      sections: Array.from({ length: 10 }, () => ({ ...REPORT.sections[0], measures })),
    };

    const { detail, pdf } = await renderScorecardPdfWithinLimit(largest, { timeZone: 'UTC' });

    expect(detail).toBe('full');
    expect(pdf?.byteLength).toBeLessThan(MAX_PDF_BYTES / 10);
  });

  it('is the full PDF when it fits', async () => {
    const { detail, pdf } = await renderScorecardPdfWithinLimit(REPORT, { timeZone: 'UTC' });

    expect(detail).toBe('full');
    expect(await contentOfPage(pdf!, 0)).toContain(asDrawn('Pages failing Core Web Vitals'));
  });

  it('is the compact PDF when only that fits', async () => {
    const full = await renderScorecardPdf(REPORT);
    const compact = await renderScorecardPdf(REPORT, { compact: true });

    const result = await renderScorecardPdfWithinLimit(REPORT, {
      timeZone: 'UTC',
      maxBytes: compact.byteLength,
    });

    expect(compact.byteLength).toBeLessThan(full.byteLength);
    expect(result.detail).toBe('compact');
    expect(result.pdf?.byteLength).toBe(compact.byteLength);
    expect(await contentOfPage(result.pdf!, 0)).not.toContain(
      asDrawn('Pages failing Core Web Vitals')
    );
  });

  it('is no PDF when even the compact one is over the limit', async () => {
    const compact = await renderScorecardPdf(REPORT, { compact: true });

    const result = await renderScorecardPdfWithinLimit(REPORT, {
      timeZone: 'UTC',
      maxBytes: compact.byteLength - 1,
    });

    expect(result).toEqual({ detail: 'omitted' });
  });
});
