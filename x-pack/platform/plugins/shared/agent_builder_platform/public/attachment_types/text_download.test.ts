/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getTextDownload } from './text_download';

describe('getTextDownload', () => {
  it.each([undefined, '', '   ', '.', '..', '../', '/', '\u202E', ':*?'])(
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
    ['report.markdown', 'text/markdown'],
    ['data.csv', 'text/csv'],
    ['data.tsv', 'text/tab-separated-values'],
    ['page.html', 'text/html'],
    ['page.htm', 'text/html'],
    ['data.json', 'application/json'],
    ['config.yaml', 'application/yaml'],
    ['config.yml', 'application/yaml'],
    ['data.xml', 'application/xml'],
    ['query.sql', 'text/plain'],
    ['run.log', 'text/plain'],
    ['notes.txt', 'text/plain'],
    ['REPORT.MD', 'text/markdown'],
  ])('keeps %s and picks its MIME type', (name, mimeType) => {
    expect(getTextDownload(name)).toEqual({ fileName: name, mimeType });
  });

  it.each([
    ['run.bat', 'run.bat.txt'],
    ['script.js', 'script.js.txt'],
    ['install.sh', 'install.sh.txt'],
    ['payload.exe', 'payload.exe.txt'],
    ['archive.tar.xyz', 'archive.tar.xyz.txt'],
    ['README', 'README.txt'],
    ['md', 'md.txt'],
  ])('adds .txt to %s so it is never saved as something the OS runs', (name, fileName) => {
    expect(getTextDownload(name)).toEqual({ fileName, mimeType: 'text/plain' });
  });

  it.each([
    ['../../etc/passwd', 'passwd.txt'],
    ['reports/2026/summary.md', 'summary.md'],
    ['C:\\temp\\summary.md', 'summary.md'],
    ['.hidden.md', 'hidden.md'],
    ['  report.md  ', 'report.md'],
    [' ..hidden.md', 'hidden.md'],
    ['report.md.', 'report.md'],
    ['rep\u0000ort\n.md', 'report.md'],
    ['report: v2?.md', 'report v2.md'],
    ['report<1>|"a".md', 'report1a.md'],
  ])('cleans the name %p to %s', (name, fileName) => {
    expect(getTextDownload(name).fileName).toBe(fileName);
  });

  it.each(['x.constructor', 'x.toString', 'x.__proto__'])(
    'does not treat the object prototype key in %s as an extension',
    (name) => {
      expect(getTextDownload(name)).toEqual({ fileName: `${name}.txt`, mimeType: 'text/plain' });
    }
  );

  it('removes the right-to-left override so the extension cannot be disguised', () => {
    expect(getTextDownload('report\u202Etxt.js').fileName).toBe('reporttxt.js.txt');
  });

  it('shortens a long name and keeps its extension', () => {
    const { fileName } = getTextDownload(`${'a'.repeat(300)}.md`);

    expect(fileName).toHaveLength(200);
    expect(fileName.endsWith('.md')).toBe(true);
  });
});
