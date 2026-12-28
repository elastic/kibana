/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_TEXT_ATTACHMENT_FILENAME,
  getMimeType,
  sanitizeFilename,
} from './text_attachment_download';

describe('sanitizeFilename', () => {
  it('falls back to the default for undefined', () => {
    expect(sanitizeFilename(undefined)).toBe(DEFAULT_TEXT_ATTACHMENT_FILENAME);
  });

  it('falls back to the default for an empty or blank name', () => {
    expect(sanitizeFilename('')).toBe(DEFAULT_TEXT_ATTACHMENT_FILENAME);
    expect(sanitizeFilename('   ')).toBe(DEFAULT_TEXT_ATTACHMENT_FILENAME);
  });

  it('keeps a normal name', () => {
    expect(sanitizeFilename('report.md')).toBe('report.md');
  });

  it('removes path traversal', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd.txt');
  });

  it('keeps only the part after the last slash', () => {
    expect(sanitizeFilename('a/b/report.md')).toBe('report.md');
  });

  it('keeps only the part after the last backslash', () => {
    expect(sanitizeFilename('C:\\x\\report.MD')).toBe('report.MD');
  });

  it('falls back to the default for names made only of dots', () => {
    expect(sanitizeFilename('..')).toBe(DEFAULT_TEXT_ATTACHMENT_FILENAME);
    expect(sanitizeFilename('.')).toBe(DEFAULT_TEXT_ATTACHMENT_FILENAME);
  });

  it('drops leading dots from hidden names', () => {
    expect(sanitizeFilename('.hidden')).toBe('hidden.txt');
    expect(sanitizeFilename('.env.json')).toBe('env.json');
  });

  it('appends .txt when there is no extension', () => {
    expect(sanitizeFilename('report')).toBe('report.txt');
  });

  it('removes control characters and reserved characters', () => {
    expect(sanitizeFilename('re\u0000po\nrt:*?"<>|.csv')).toBe('report.csv');
  });

  it('trims whitespace and trailing dots', () => {
    expect(sanitizeFilename('  report.md  ')).toBe('report.md');
    expect(sanitizeFilename('report.')).toBe('report.txt');
  });

  it('adds .txt to an extension that is not a known text type', () => {
    expect(sanitizeFilename('config.yaml')).toBe('config.yaml.txt');
    expect(sanitizeFilename('Q3-report.js')).toBe('Q3-report.js.txt');
    expect(sanitizeFilename('run.BAT')).toBe('run.BAT.txt');
  });

  it('keeps every known text extension', () => {
    ['a.md', 'a.markdown', 'a.csv', 'a.html', 'a.htm', 'a.json', 'a.txt'].forEach((name) =>
      expect(sanitizeFilename(name)).toBe(name)
    );
  });

  it('removes invisible format characters like the right-to-left override', () => {
    expect(sanitizeFilename('report\u202Etxt.js')).toBe('reporttxt.js.txt');
    expect(sanitizeFilename('rep\u200Bort.md')).toBe('report.md');
  });

  it('caps a very long name and keeps the extension', () => {
    const result = sanitizeFilename(`${'a'.repeat(500)}.md`);
    expect(result).toHaveLength(200);
    expect(result.endsWith('.md')).toBe(true);
  });

  it('caps a very long name without extension and appends .txt', () => {
    const result = sanitizeFilename('a'.repeat(500));
    expect(result).toBe(`${'a'.repeat(196)}.txt`);
  });
});

describe('getMimeType', () => {
  it.each([
    ['report.md', 'text/markdown'],
    ['notes.markdown', 'text/markdown'],
    ['data.csv', 'text/csv'],
    ['page.html', 'text/html'],
    ['page.htm', 'text/html'],
    ['data.json', 'application/json'],
    ['notes.txt', 'text/plain'],
  ])('maps %s to %s', (filename, expected) => {
    expect(getMimeType(filename)).toBe(expected);
  });

  it('ignores the case of the extension', () => {
    expect(getMimeType('REPORT.MD')).toBe('text/markdown');
    expect(getMimeType('DATA.JSON')).toBe('application/json');
  });

  it('uses text/plain for an unknown extension', () => {
    expect(getMimeType('config.yaml')).toBe('text/plain');
  });

  it('uses text/plain when there is no extension', () => {
    expect(getMimeType('report')).toBe('text/plain');
  });
});
