/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getTextDownload } from './text_download';

describe('getTextDownload', () => {
  it.each([undefined, '', '   ', '..', '../', '/', '.'])(
    'falls back to attachment.txt for the name %p',
    (name) => {
      expect(getTextDownload(name)).toEqual({
        fileName: 'attachment.txt',
        mimeType: 'text/plain',
      });
    }
  );

  it.each([
    ['report.md', 'text/markdown'],
    ['data.csv', 'text/csv'],
    ['page.html', 'text/html'],
    ['page.htm', 'text/html'],
    ['data.json', 'application/json'],
    ['REPORT.MD', 'text/markdown'],
    ['notes.txt', 'text/plain'],
    ['archive.tar.xyz', 'text/plain'],
    ['README', 'text/plain'],
    ['md', 'text/plain'],
  ])('picks the MIME type of %s from its extension', (name, mimeType) => {
    expect(getTextDownload(name)).toEqual({ fileName: name, mimeType });
  });

  it.each([
    ['../../etc/passwd', 'passwd'],
    ['reports/2026/summary.md', 'summary.md'],
    ['C:\\temp\\summary.md', 'summary.md'],
    ['.hidden.md', 'hidden.md'],
    ['  report.md  ', 'report.md'],
    [' ..hidden.md', 'hidden.md'],
    ['rep\u0000ort\n.md', 'report.md'],
  ])('cleans the name %p to %s', (name, fileName) => {
    expect(getTextDownload(name).fileName).toBe(fileName);
  });
});
