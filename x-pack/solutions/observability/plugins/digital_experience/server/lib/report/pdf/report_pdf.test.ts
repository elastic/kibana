/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PDFDocument } from 'pdf-lib';
import { asDrawn, contentOfPage as contentOf } from './pdf_test_helpers';
import type { PdfReport, PdfRow, PdfTable } from './report_pdf';
import { formatUtcDateTime, PDF_CONTENT_WIDTH, renderReportPdf } from './report_pdf';

const COLUMNS: PdfTable['columns'] = [
  { heading: 'Name', align: 'left', offset: 8, maxWidth: 200 },
  { heading: 'Value', align: 'right', offset: PDF_CONTENT_WIDTH - 8 },
];

const row = (index: number, overrides: Partial<PdfRow> = {}): PdfRow => ({
  cells: [{ text: `Row ${index}` }, { text: String(index), bold: true, tone: 'poor' }],
  ...overrides,
});

const rows = (count: number): PdfRow[] => Array.from({ length: count }, (_, index) => row(index));

const report = (tables: PdfTable[], overrides: Partial<PdfReport> = {}): PdfReport => ({
  documentTitle: 'Release report',
  title: 'Digital Experience release report',
  subject: 'shop',
  scope: [{ text: 'production', emphasis: true }, { text: 'Version 2 against version 1' }],
  tables,
  footer: 'Generated',
  generatedAt: Date.UTC(2026, 10, 16, 8),
  ...overrides,
});

const pageCountOf = async (pdf: Uint8Array) => (await PDFDocument.load(pdf)).getPageCount();

describe('renderReportPdf', () => {
  it('renders a report that is not a scorecard, with its title and creation date', async () => {
    const pdf = await renderReportPdf(
      report([{ title: 'Versions', columns: COLUMNS, rows: rows(3) }], {
        callout: { tone: 'good', title: 'Nothing got worse.', details: 'Version 1 was the same.' },
      })
    );

    const document = await PDFDocument.load(pdf);
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe('%PDF-');
    expect(document.getTitle()).toBe('Release report');
    expect(document.getCreationDate()?.toISOString()).toBe('2026-11-16T08:00:00.000Z');
    expect(document.getPageCount()).toBe(1);
  });

  it('continues a long table on the next page', async () => {
    const pdf = await renderReportPdf(
      report([{ title: 'Many', columns: COLUMNS, rows: rows(60) }])
    );

    expect(await pageCountOf(pdf)).toBeGreaterThan(1);
  });

  it('moves a table that should stay together to the next page instead of splitting it', async () => {
    const short: PdfTable = { title: 'Short', columns: COLUMNS, rows: rows(5) };

    // For some number of rows above it, the short table starts too low to fit on the first page.
    const results = await Promise.all(
      Array.from({ length: 12 }, async (_, index) => {
        const many: PdfTable = { title: 'Many', columns: COLUMNS, rows: rows(15 + index) };
        const split = await renderReportPdf(report([many, short]));
        const together = await renderReportPdf(report([many, { ...short, keepTogether: true }]));
        return {
          splitPages: await pageCountOf(split),
          togetherPages: await pageCountOf(together),
          same: Buffer.from(together).equals(Buffer.from(split)),
        };
      })
    );

    expect(results.some(({ same }) => !same)).toBe(true);
    results.forEach(({ splitPages, togetherPages }) =>
      expect(togetherPages).toBeGreaterThanOrEqual(splitPages)
    );
  });

  it('draws the shares of a row, and text the standard fonts cannot encode', async () => {
    const pdf = await renderReportPdf(
      report(
        [
          {
            title: 'Vitals',
            columns: COLUMNS,
            rows: [
              row(1, {
                shares: { good: 0.5, needsImprovement: 0.3, poor: 0.2, label: '50% good' },
              }),
              row(2, { cells: [{ text: '商店 \u{1F6D2}\nshop'.repeat(50) }, { text: '1' }] }),
            ],
          },
        ],
        { subject: '商店 shop'.repeat(40) }
      )
    );

    await expect(PDFDocument.load(pdf)).resolves.toBeDefined();
  });

  it('renders a report without a callout or tables', async () => {
    await expect(renderReportPdf(report([], { scope: [] }))).resolves.toBeDefined();
  });
});

describe('renderReportPdf, over many pages', () => {
  it('draws the headings of a table again at the top of each page it continues on', async () => {
    const pdf = await renderReportPdf(
      report([{ title: 'Many', columns: COLUMNS, rows: rows(60) }])
    );

    const pages = await pageCountOf(pdf);
    expect(pages).toBeGreaterThan(1);
    // `Name` is the heading of the first column: on every page, since each starts with its rows.
    for (let index = 0; index < pages; index++) {
      expect(await contentOf(pdf, index)).toContain(asDrawn('Name'));
    }
  });

  it('does not stall on a label of a hundred thousand characters', async () => {
    const started = Date.now();
    const pdf = await renderReportPdf(
      report([
        {
          title: 'Long',
          columns: COLUMNS,
          rows: [row(1, { cells: [{ text: 'x'.repeat(100000) }, { text: '1' }] })],
        },
      ])
    );

    await expect(PDFDocument.load(pdf)).resolves.toBeDefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('keeps the bar of shares out of range within the page', async () => {
    const pdf = await renderReportPdf(
      report([
        {
          title: 'Vitals',
          columns: COLUMNS,
          rows: [
            row(1, { shares: { good: 5, needsImprovement: -1, poor: Number.NaN, label: 'x' } }),
          ],
        },
      ])
    );

    // pdf-lib draws a rectangle as a path: moved to its corner, then its height and its width.
    const rectangles = [
      ...(await contentOf(pdf, 0)).matchAll(
        /1 0 0 1 ([\d.-]+) [\d.-]+ cm\n1 0 0 1 0 0 cm\n1 0 0 1 0 0 cm\n0 0 m\n0 [\d.-]+ l\n([\d.-]+) [\d.-]+ l/g
      ),
    ];
    expect(rectangles.length).toBeGreaterThan(0);
    rectangles.forEach(([, x, width]) =>
      expect(Number(x) + Number(width)).toBeLessThanOrEqual(596)
    );
  });

  it('names Kibana as its producer, not the library', async () => {
    const document = await PDFDocument.load(await renderReportPdf(report([])), {
      updateMetadata: false,
    });

    expect(document.getProducer()).toBe('Elastic Kibana');
    expect(document.getCreator()).toBe('Elastic Digital Experience');
  });
});

describe('formatUtcDateTime', () => {
  it('writes the minute in UTC', () => {
    expect(formatUtcDateTime(Date.UTC(2026, 10, 16, 8, 5, 59))).toBe('2026-11-16 08:05 UTC');
  });

  it('does not fail on a date that cannot be written', () => {
    expect(formatUtcDateTime(1e20)).toBe('-');
    expect(formatUtcDateTime(Number.NaN)).toBe('-');
  });
});
