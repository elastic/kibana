/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PDFDocument } from 'pdf-lib';
import type { ScorecardMeasure, ScorecardReport } from '../../../common/types/scorecard';
import { asDrawn, contentOfPage, linkActionKeysOfPage, linksOfPage } from './pdf/pdf_test_helpers';
import { formatChange, renderScorecardPdf } from './scorecard_pdf';

const measure = (overrides: Partial<ScorecardMeasure> = {}): ScorecardMeasure => ({
  id: 'm',
  label: 'M',
  unit: 'count',
  value: 1,
  previous: 1,
  change: null,
  changeUnit: 'relative',
  direction: 'unknown',
  baseline: null,
  baselineChange: null,
  sampleCount: null,
  rating: null,
  ratings: null,
  ...overrides,
});

const report = (serviceName: string): ScorecardReport => ({
  serviceName,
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
  worstPages: [],
  sections: [
    {
      id: 'traffic',
      title: 'Traffic',
      measures: [
        measure({
          id: 'sessions',
          label: 'Sessions',
          value: 12345,
          previous: 11000,
          change: 0.122,
          direction: 'neutral',
        }),
      ],
    },
    {
      id: 'webVitals',
      title: 'Web vitals',
      measures: [
        measure({
          id: 'lcp',
          label: 'Largest Contentful Paint',
          unit: 'ms',
          value: 2600,
          previous: 2400,
          change: 0.083,
          direction: 'worse',
          rating: 'needsImprovement',
          ratings: { good: 0.6, needsImprovement: 0.3, poor: 0.1 },
        }),
      ],
    },
  ],
});

describe('renderScorecardPdf', () => {
  it('renders a PDF that can be read back', async () => {
    const bytes = await renderScorecardPdf(report('shop'));

    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe('%PDF-');
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe('shop scorecard');
  });

  it.each([
    ['passed', []],
    ['failed', ['lcp', 'inp', 'cls']],
    ['notAssessed', []],
  ] as const)('renders a %s Core Web Vitals assessment', async (status, failing) => {
    const base = report('shop');
    const bytes = await renderScorecardPdf({
      ...base,
      coreWebVitals: {
        current: { status, failing: [...failing] },
        previous: base.coreWebVitals.previous,
      },
    });

    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it('renders the pages that fail the Core Web Vitals, however long their URL', async () => {
    const base = report('shop');
    const bytes = await renderScorecardPdf({
      ...base,
      worstPages: [
        {
          page: '/products/{slug}',
          pageLoads: 12345,
          lcpP75Ms: 4200,
          inpP75Ms: null,
          clsP75: 0.02,
          failing: ['lcp'],
          jsErrors: null,
        },
        {
          page: `/${'segment/'.repeat(80)}`,
          pageLoads: 10,
          lcpP75Ms: 1000,
          inpP75Ms: 700,
          clsP75: 0.5,
          failing: ['inp', 'cls'],
          jsErrors: 1,
        },
      ],
    });

    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it('renders application names that the standard fonts cannot encode', async () => {
    const bytes = await renderScorecardPdf(report('商店 shop \u{1F6D2}\nsecond line'));

    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it('renders a very long application name', async () => {
    const bytes = await renderScorecardPdf(report('shop-'.repeat(200)));

    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });
});

describe('the text of the PDF', () => {
  it('is English by the id of each measure, whatever language the data is labelled in', async () => {
    const base = report('shop');
    const translated = {
      ...base,
      sections: base.sections.map((section) => ({
        ...section,
        title: '訪問',
        measures: section.measures.map((entry) => ({ ...entry, label: '訪問数' })),
      })),
    };

    const content = await contentOfPage(await renderScorecardPdf(translated), 0);

    expect(content).toContain(asDrawn('Traffic and errors'));
    expect(content).toContain(asDrawn('Core Web Vitals'));
    expect(content).not.toContain(asDrawn('?'.repeat(2)));
  });

  it('keeps the label of a measure it does not know', async () => {
    const base = report('shop');
    const content = await contentOfPage(
      await renderScorecardPdf({
        ...base,
        sections: [
          {
            id: 'traffic',
            title: 'Traffic',
            measures: [measure({ id: 'future', label: 'New measure' })],
          },
        ],
      }),
      0
    );

    expect(content).toContain(asDrawn('New measure'));
  });

  it('writes the periods in the time zone, as their first and last day', async () => {
    const base = report('shop');
    // Midnight in New York is 05:00 UTC.
    const period = { start: Date.UTC(2026, 10, 9, 5), end: Date.UTC(2026, 10, 16, 5) };
    const content = await contentOfPage(
      await renderScorecardPdf({ ...base, period }, { timeZone: 'America/New_York' }),
      0
    );

    expect(content).toContain(asDrawn('Period: 2026-11-09 - 2026-11-15 (America/New_York)'));
  });

  it.each([
    ['ENVIRONMENT_ALL', 'All environments'],
    ['ENVIRONMENT_NOT_DEFINED', 'Not defined'],
    ['production', 'production'],
  ])('names the environment %s as %s', async (environment, label) => {
    const content = await contentOfPage(
      await renderScorecardPdf({ ...report('shop'), environment }),
      0
    );

    expect(content).toContain(asDrawn(label));
  });
});

describe('formatChange', () => {
  it('signs a relative change', () => {
    expect(formatChange(measure({ change: 0.123 }))).toBe('+12.3%');
    expect(formatChange(measure({ change: -0.05 }))).toBe('-5.0%');
    expect(formatChange(measure({ change: -0.0004 }))).toBe('0.0%');
  });

  it('shows a change of shares in percentage points', () => {
    expect(formatChange(measure({ change: 0.01, changeUnit: 'percentagePoints' }))).toBe('+1.0 pp');
    expect(formatChange(measure({ change: 0, changeUnit: 'percentagePoints' }))).toBe('0.0 pp');
  });

  it('shows no change, a value from zero and a missing value', () => {
    expect(formatChange(measure({ value: 0, previous: 0 }))).toBe('0.0%');
    expect(formatChange(measure({ value: 4, previous: 0 }))).toBe('new');
    expect(formatChange(measure({ value: null }))).toBe('-');
  });

  describe('baselines, samples and links', () => {
    const withData = (): ScorecardReport => {
      const base = report('shop');
      return {
        ...base,
        worstPages: [
          {
            page: '/products/{slug}',
            pageLoads: 40,
            lcpP75Ms: 4200,
            inpP75Ms: null,
            clsP75: 0.02,
            failing: ['lcp'],
            jsErrors: null,
          },
        ],
        sections: [
          {
            id: 'traffic',
            title: 'Traffic',
            measures: [
              measure({
                id: 'loadTime',
                label: 'Page load time (p75)',
                unit: 'ms',
                value: 1800,
                previous: 1700,
                baseline: 1650,
                sampleCount: 98765,
              }),
              measure({ id: 'sessions', label: 'Sessions', baseline: 4321, sampleCount: null }),
            ],
          },
        ],
      };
    };
    const links = {
      report: 'https://kibana.example.com/app/digital_experience?tab=reports',
      pages: { '/products/{slug}': 'https://kibana.example.com/app/digital_experience?page=1' },
    };

    it('shows the baseline of the last 4 periods and the sample count of each measure', async () => {
      const text = await contentOfPage(await renderScorecardPdf(withData()), 0);

      expect(text).toContain(asDrawn('Last 4 periods'));
      expect(text).toContain(asDrawn('Samples'));
      expect(text).toContain(asDrawn('1.65 s'));
      expect(text).toContain(asDrawn('98,765'));
      expect(text).toContain(asDrawn('4,321'));
    });

    it('links the report and each worst page back to Kibana', async () => {
      const bytes = await renderScorecardPdf(withData(), { links });

      expect(await linksOfPage(bytes, 0)).toEqual([links.report, links.pages['/products/{slug}']]);
      expect(await contentOfPage(bytes, 0)).toContain(asDrawn('View in Kibana'));
      expect(await contentOfPage(bytes, 0)).toContain('0 0.38 0.8 rg');
    });

    it('keeps a URL with parentheses and backslashes as one URL, whatever it holds', async () => {
      const hostile = 'https://kibana.example.com/app?q=x)>>/S/Launch/F(calc\\)(';

      const bytes = await renderScorecardPdf(withData(), { links: { report: hostile } });

      expect(await linksOfPage(bytes, 0)).toEqual([hostile]);
      expect(await linkActionKeysOfPage(bytes, 0)).toEqual([['/S', '/Type', '/URI']]);
    });

    it('leaves out a link that is not an http(s) URL', async () => {
      const bytes = await renderScorecardPdf(withData(), {
        links: {
          report: 'data:text/html,<b>x</b>',
          pages: { '/products/{slug}': 'file:///etc/hosts' },
        },
      });

      expect(await linksOfPage(bytes, 0)).toEqual([]);
      // Nor does it look like a link: no link blue, which the headings and verdicts do not use.
      expect(await contentOfPage(bytes, 0)).not.toContain('0 0.38 0.8 rg');
    });

    it('is smaller as a compact PDF: no worst pages, baselines, samples or rating bars', async () => {
      const full = await renderScorecardPdf(withData(), { links });
      const compact = await renderScorecardPdf(withData(), { links, compact: true });

      expect(compact.byteLength).toBeLessThan(full.byteLength);
      const text = await contentOfPage(compact, 0);
      expect(text).not.toContain(asDrawn('Last 4 periods'));
      expect(text).not.toContain(asDrawn('Pages failing Core Web Vitals'));
      expect(await linksOfPage(compact, 0)).toEqual([links.report]);
    });
  });
});
