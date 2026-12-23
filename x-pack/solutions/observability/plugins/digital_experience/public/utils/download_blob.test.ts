/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { downloadBlob } from './download_blob';

const createObjectURL = jest.fn(() => 'blob:report');
const revokeObjectURL = jest.fn();

// The jest jsdom polyfill installs a non-writable `URL.createObjectURL`, so shadow it on a subclass.
class MockURL extends URL {
  static createObjectURL = createObjectURL;
  static revokeObjectURL = revokeObjectURL;
}

describe('downloadBlob', () => {
  const OriginalURL = URL;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Object.defineProperty(global, 'URL', { value: MockURL, writable: true, configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(global, 'URL', {
      value: OriginalURL,
      writable: true,
      configurable: true,
    });
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('clicks a link to the blob under the file name, then releases the URL', () => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const blob = new Blob(['%PDF-']);

    downloadBlob(blob, 'scorecard.pdf');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(click).toHaveBeenCalledTimes(1);
    const anchor = click.mock.contexts[0] as HTMLAnchorElement;
    expect(anchor.download).toBe('scorecard.pdf');
    expect(anchor.href).toBe('blob:report');
    expect(document.body.contains(anchor)).toBe(false);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    jest.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:report');
  });
});
