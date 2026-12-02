/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachFiles } from './attach_files';

const png = (name: string) => new File([''], name, { type: 'image/png' });

describe('attachFiles', () => {
  const insertPlaceholder = jest.fn();
  const onUnsupportedFile = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts a placeholder for every attached file', () => {
    attachFiles({
      files: [png('a.png'), png('b.png')],
      onPasteFile: (file) => file.name,
      acceptedFileMimeTypes: [],
      insertPlaceholder,
    });

    expect(insertPlaceholder.mock.calls).toEqual([
      ['a.png', 'image'],
      ['b.png', 'image'],
    ]);
  });

  it('stops at the first refused file', () => {
    const onPasteFile = jest
      .fn<string | undefined, [File]>()
      .mockReturnValueOnce('a.png')
      .mockReturnValueOnce(undefined);

    attachFiles({
      files: [png('a.png'), png('b.png'), png('c.png')],
      onPasteFile,
      acceptedFileMimeTypes: [],
      insertPlaceholder,
    });

    expect(onPasteFile).toHaveBeenCalledTimes(2);
    expect(insertPlaceholder.mock.calls).toEqual([['a.png', 'image']]);
  });

  it('reports an unsupported file and stops', () => {
    const onPasteFile = jest.fn((file: File) => file.name);
    const unsupported = new File([''], 'notes.xyz', { type: 'application/x-unknown' });

    attachFiles({
      files: [png('a.png'), unsupported, png('c.png')],
      onPasteFile,
      onUnsupportedFile,
      acceptedFileMimeTypes: [],
      insertPlaceholder,
    });

    expect(onUnsupportedFile).toHaveBeenCalledWith(unsupported);
    expect(onPasteFile).toHaveBeenCalledTimes(1);
    expect(insertPlaceholder.mock.calls).toEqual([['a.png', 'image']]);
  });
});
