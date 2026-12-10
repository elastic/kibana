/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PDF_CONTENT_TYPE } from '../../../../common/step_types/pdf_attachment';
import { toPdfAttachment, toPdfFileName, toPdfResponseOptions } from './pdf_file';

describe('toPdfFileName', () => {
  it('names the kind of report, the subject and the day', () => {
    expect(
      toPdfFileName({
        reportKind: 'scorecard',
        subject: 'shop',
        generatedAt: Date.UTC(2026, 11, 3, 8),
      })
    ).toBe('digital-experience-scorecard-shop-2026-12-03.pdf');
  });

  it('makes the subject safe for a file system and keeps it short', () => {
    const name = toPdfFileName({
      reportKind: 'scorecard',
      subject: `../shop/web app "${'x'.repeat(100)}"`,
      generatedAt: 0,
    });

    expect(name).toMatch(/^digital-experience-scorecard-[A-Za-z0-9._-]{1,64}-1970-01-01\.pdf$/);
    expect(name).not.toContain('/');
  });
});

describe('toPdfAttachment', () => {
  it('shapes the PDF as a base64 email attachment', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 body');

    const attachment = toPdfAttachment({ pdf, fileName: 'report.pdf' });

    expect(attachment).toEqual({
      filename: 'report.pdf',
      content: Buffer.from('%PDF-1.7 body').toString('base64'),
      contentType: PDF_CONTENT_TYPE,
      encoding: 'base64',
    });
  });
});

describe('toPdfResponseOptions', () => {
  it('downloads the PDF under its file name', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 body');

    const options = toPdfResponseOptions({ pdf, fileName: 'report.pdf' });

    expect(options.body.equals(Buffer.from(pdf))).toBe(true);
    expect(options.headers).toEqual({
      'content-type': 'application/pdf',
      'content-disposition': 'attachment; filename="report.pdf"',
    });
  });
});
