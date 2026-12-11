/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachFiles } from './attach_files';

const file = (name: string, type: string) => new File([''], name, { type });

const PDF_AND_TEXT = ['application/pdf', 'text/markdown', 'text/plain', 'text/csv'] as const;

describe('attachFiles', () => {
  const onUnsupportedFile = jest.fn();
  const insertPlaceholder = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts a placeholder for each file, in order, with its kind', () => {
    const onPasteFile = jest.fn((f: File) => f.name);

    attachFiles({
      files: [
        file('a.png', 'image/png'),
        file('report.pdf', 'application/pdf'),
        file('notes.md', ''),
      ],
      acceptedFileMimeTypes: PDF_AND_TEXT,
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(insertPlaceholder.mock.calls).toEqual([
      ['a.png', 'image'],
      ['report.pdf', 'binary'],
      ['notes.md', 'text'],
    ]);
  });

  it('stops at the first file that is refused', () => {
    const onPasteFile = jest.fn().mockReturnValueOnce('a.png').mockReturnValueOnce(undefined);

    attachFiles({
      files: [file('a.png', 'image/png'), file('b.png', 'image/png'), file('c.png', 'image/png')],
      acceptedFileMimeTypes: PDF_AND_TEXT,
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onPasteFile).toHaveBeenCalledTimes(2);
    expect(insertPlaceholder).toHaveBeenCalledTimes(1);
  });

  it('stops at the first file that is not supported', () => {
    const onPasteFile = jest.fn((f: File) => f.name);
    const docx = file(
      'report.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );

    attachFiles({
      files: [file('a.png', 'image/png'), docx, file('b.png', 'image/png')],
      acceptedFileMimeTypes: PDF_AND_TEXT,
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onUnsupportedFile).toHaveBeenCalledWith(docx);
    expect(onPasteFile).toHaveBeenCalledTimes(1);
    expect(insertPlaceholder.mock.calls).toEqual([['a.png', 'image']]);
  });

  it('treats a PDF as unsupported when the server cannot read PDFs', () => {
    const onPasteFile = jest.fn((f: File) => f.name);
    const pdf = file('report.pdf', 'application/pdf');

    attachFiles({
      files: [pdf],
      acceptedFileMimeTypes: ['text/markdown', 'text/plain', 'text/csv'],
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onUnsupportedFile).toHaveBeenCalledWith(pdf);
    expect(onPasteFile).not.toHaveBeenCalled();
  });

  it('leaves the check of the image type to the upload', () => {
    // The image upload refuses a GIF at once, with its own message that names the supported types.
    const onPasteFile = jest.fn().mockReturnValue(undefined);

    attachFiles({
      files: [file('a.gif', 'image/gif')],
      acceptedFileMimeTypes: PDF_AND_TEXT,
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onPasteFile).toHaveBeenCalledTimes(1);
    expect(onUnsupportedFile).not.toHaveBeenCalled();
    expect(insertPlaceholder).not.toHaveBeenCalled();
  });
});
