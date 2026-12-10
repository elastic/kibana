/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PDFDocument } from 'pdf-lib';
import type { ScorecardReport } from '../../../common/types/scorecard';
import { buildScorecardChatSummary } from './scorecard_chat_summary';
import { renderScorecardPdf } from './scorecard_pdf';
import { buildScorecardSummary } from './scorecard_summary';
import { contentOfPage } from './pdf/pdf_test_helpers';
import { toWorstPages } from './worst_pages_search';

/*
 * The email and the PDF are made from the report data alone, and worst pages are grouped by
 * `url.template`. Whatever else a document carries, like a user, an email address or the query
 * string of a URL, has to stay out of both: they are sent to people who may not see the data.
 */

const PERSONAL = [
  'alice@example.com',
  'user-4711',
  's3cr3t-token',
  'sess-9f8e7d',
  'Alice Example',
] as const;

const vital = (value: number) => ({ doc_count: 1, value: { values: [{ key: 75, value }] } });

/** Worst pages as the search returns them, one of them reported with a query string by its app. */
const worstPages = toWorstPages({
  inEnvironment: {
    pages: {
      buckets: [
        {
          key: `/orders/{id}?email=${PERSONAL[0]}&user=${PERSONAL[1]}&token=${PERSONAL[2]}#${PERSONAL[3]}`,
          loads: { doc_count: 100 },
          lcp: vital(4000),
          inp: vital(100),
          cls: vital(0.01),
          jsErrors: { doc_count: 2 },
        },
      ],
    },
  },
});

const report = (): ScorecardReport => ({
  serviceName: 'shop',
  environment: 'production',
  environments: ['production'],
  period: { start: Date.UTC(2026, 10, 9), end: Date.UTC(2026, 10, 16) },
  previousPeriod: { start: Date.UTC(2026, 10, 2), end: Date.UTC(2026, 10, 9) },
  baselinePeriod: { start: Date.UTC(2026, 9, 12), end: Date.UTC(2026, 10, 9) },
  coreWebVitals: {
    current: { status: 'failed', failing: ['lcp'] },
    previous: { status: 'passed', failing: [] },
  },
  generatedAt: Date.UTC(2026, 10, 16, 8),
  worstPages,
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
          // Not part of the report: a document of the data must not leak through a field.
          ...({ 'user.id': PERSONAL[1], 'user.email': PERSONAL[0] } as object),
        },
      ],
      ...({ 'user.full_name': PERSONAL[4] } as object),
    },
  ],
  ...({ 'url.full': `https://shop.example.com/?token=${PERSONAL[2]}` } as object),
});

const everyText = async (pdf: Uint8Array): Promise<string> => {
  const { length } = (await PDFDocument.load(pdf)).getPages();
  const pages = await Promise.all(Array.from({ length }, (_, index) => contentOfPage(pdf, index)));
  // The content of each page, as drawn (hex), and the whole file as it is, links and metadata too.
  return [...pages, Buffer.from(pdf).toString('latin1')].join('\n');
};

const hexOf = (text: string) => Buffer.from(text, 'latin1').toString('hex').toUpperCase();

describe('personal data in the scorecard PDF and email', () => {
  it('groups the worst pages by route, with no query string or fragment of a URL', () => {
    expect(worstPages.map(({ page }) => page)).toEqual(['/orders/{id}']);
  });

  it('keeps user identifiers, emails and query strings out of the PDF', async () => {
    const pdf = await renderScorecardPdf(report(), {
      links: {
        report: 'https://kibana.example.com/app/digital_experience?tab=reports',
        pages: { '/orders/{id}': 'https://kibana.example.com/app/digital_experience?page=1' },
      },
    });

    const text = await everyText(pdf);
    for (const value of PERSONAL) {
      expect(text).not.toContain(value);
      expect(text).not.toContain(hexOf(value));
    }
    expect(text).not.toContain('?email=');
    expect(text).toContain(hexOf('/orders/{id}'));
  });

  it('keeps user identifiers, emails and query strings out of the email and the chat messages', () => {
    const scorecard = report();
    const pageLinks = new Map([
      ['/orders/{id}', 'https://kibana.example.com/app/digital_experience?page=1'],
    ]);
    const messages = [
      buildScorecardSummary(
        scorecard,
        'UTC',
        'https://kibana.example.com/app/digital_experience?tab=reports',
        {},
        pageLinks
      ),
      buildScorecardChatSummary(
        'slack',
        scorecard,
        'UTC',
        'https://kibana.example.com/app/digital_experience?tab=reports',
        {}
      ),
      buildScorecardChatSummary(
        'teams',
        scorecard,
        'UTC',
        'https://kibana.example.com/app/digital_experience?tab=reports',
        {}
      ),
    ];

    for (const message of messages) {
      for (const value of PERSONAL) {
        expect(message).not.toContain(value);
      }
      expect(message).not.toContain('?email=');
    }
  });
});
