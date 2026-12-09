/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { attachImages } from './attach_images';

const file = (name: string, type: string) => new File([''], name, { type });

describe('attachImages', () => {
  const onUnsupportedFile = jest.fn();
  const insertPlaceholder = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts a placeholder for each image, in order', () => {
    const onPasteFile = jest.fn((f: File) => f.name);

    attachImages({
      files: [file('a.png', 'image/png'), file('b.png', 'image/png')],
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(insertPlaceholder.mock.calls).toEqual([['a.png'], ['b.png']]);
  });

  it('stops at the first image that is refused', () => {
    const onPasteFile = jest.fn().mockReturnValueOnce('a.png').mockReturnValueOnce(undefined);

    attachImages({
      files: [file('a.png', 'image/png'), file('b.png', 'image/png'), file('c.png', 'image/png')],
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onPasteFile).toHaveBeenCalledTimes(2);
    expect(insertPlaceholder).toHaveBeenCalledTimes(1);
  });

  it('stops at the first file that is not an image', () => {
    const onPasteFile = jest.fn((f: File) => f.name);
    const pdf = file('report.pdf', 'application/pdf');

    attachImages({
      files: [file('a.png', 'image/png'), pdf, file('b.png', 'image/png')],
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(onUnsupportedFile).toHaveBeenCalledWith(pdf);
    expect(onPasteFile).toHaveBeenCalledTimes(1);
    expect(insertPlaceholder.mock.calls).toEqual([['a.png']]);
  });

  it.each(['image/webp', 'image/gif', 'image/svg+xml'])(
    'treats %s as unsupported and does not start its upload',
    (type) => {
      const onPasteFile = jest.fn((f: File) => f.name);
      const unsupported = file('a', type);

      attachImages({
        files: [unsupported, file('b.png', 'image/png')],
        onPasteFile,
        onUnsupportedFile,
        insertPlaceholder,
      });

      expect(onUnsupportedFile).toHaveBeenCalledTimes(1);
      expect(onUnsupportedFile).toHaveBeenCalledWith(unsupported);
      expect(onPasteFile).not.toHaveBeenCalled();
      expect(insertPlaceholder).not.toHaveBeenCalled();
    }
  );

  it('accepts JPEG images', () => {
    const onPasteFile = jest.fn((f: File) => f.name);

    attachImages({
      files: [file('a.jpg', 'image/jpeg')],
      onPasteFile,
      onUnsupportedFile,
      insertPlaceholder,
    });

    expect(insertPlaceholder).toHaveBeenCalledWith('a.jpg');
  });
});
