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
});
