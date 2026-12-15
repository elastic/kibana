/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AGENT_BUILDER_EVENT_TYPES } from '@kbn/agent-builder-common';
import { MAX_BINARY_BYTES } from '@kbn/agent-builder-common/attachments';
import { MAX_FILES_PER_MESSAGE, rejectIfTooManyFiles, rejectInvalidFile } from './file_checks';

const KB = 1024;
const MB = 1024 * KB;

const createFile = ({ name = 'invoice.pdf', type = 'application/pdf', size = 4 } = {}) =>
  new File([new Uint8Array(size)], name, { type });

const reportEvent = jest.fn();

beforeEach(() => {
  reportEvent.mockClear();
});

describe('rejectInvalidFile', () => {
  it.each([
    ['a small PDF', createFile()],
    ['a Markdown file with an empty type', createFile({ name: 'notes.md', type: '' })],
    ['a CSV file', createFile({ name: 'data.csv', type: 'text/csv' })],
    ['a text file of exactly 256 KB', createFile({ name: 'notes.txt', type: '', size: 256 * KB })],
    [
      'a PDF of exactly the maximum size',
      createFile({ size: MAX_BINARY_BYTES['application/pdf'] }),
    ],
  ])('accepts %s', (_label, file) => {
    const addErrorToast = jest.fn();

    expect(rejectInvalidFile({ file, addErrorToast, reportEvent })).toBe(false);
    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['a Word file', 'report.docx'],
    ['a file without a known type', 'README'],
  ])('rejects %s', (_label, name) => {
    const addErrorToast = jest.fn();

    expect(
      rejectInvalidFile({ file: createFile({ name, type: '' }), addErrorToast, reportEvent })
    ).toBe(true);
    expect(addErrorToast).toHaveBeenCalledWith({
      title: 'This file type is not supported.',
      text: name,
    });
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'invalid_type',
      mime_type: '',
      file_size: 4,
    });
  });

  it('rejects a PDF over its size limit and names the limit', () => {
    const addErrorToast = jest.fn();
    const file = createFile({ name: 'invoice.pdf', type: 'application/pdf', size: 10 * MB + 1 });

    expect(rejectInvalidFile({ file, addErrorToast, reportEvent })).toBe(true);
    expect(addErrorToast).toHaveBeenCalledWith({
      title: 'The file is too large. The maximum size is 10 MB.',
      text: 'invoice.pdf',
    });
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'too_large',
      mime_type: 'application/pdf',
      file_size: 10 * MB + 1,
    });
  });

  it.each([
    ['a Markdown file', 'notes.md', 'text/markdown'],
    ['a text file', 'notes.txt', 'text/plain'],
    ['a CSV file', 'data.csv', 'text/csv'],
  ])('rejects %s over 256 KB with the same message as a too long text', (_label, name, type) => {
    const addErrorToast = jest.fn();
    const file = createFile({ name, type, size: 256 * KB + 1 });

    expect(rejectInvalidFile({ file, addErrorToast, reportEvent })).toBe(true);
    expect(addErrorToast).toHaveBeenCalledWith({
      title: 'The text of the file is too long. Try a smaller file.',
      text: name,
    });
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'text_too_long',
      mime_type: type,
      file_size: 256 * KB + 1,
    });
  });

  it('uses the limit of the file type, not one limit for all', () => {
    const addErrorToast = jest.fn();

    expect(
      rejectInvalidFile({
        file: createFile({ name: 'notes.txt', type: 'text/plain', size: 300 * KB }),
        addErrorToast,
        reportEvent,
      })
    ).toBe(true);
    expect(
      rejectInvalidFile({ file: createFile({ size: 300 * KB }), addErrorToast, reportEvent })
    ).toBe(false);
  });
});

describe('rejectIfTooManyFiles', () => {
  it('allows files below the limit', () => {
    const addErrorToast = jest.fn();

    expect(
      rejectIfTooManyFiles({
        file: createFile({ name: 'notes.md', type: '' }),
        mimeType: 'text/markdown',
        currentFileCount: MAX_FILES_PER_MESSAGE - 1,
        fileName: 'notes.md',
        addErrorToast,
        reportEvent,
      })
    ).toBe(false);
    expect(addErrorToast).not.toHaveBeenCalled();
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it('blocks the file after the limit with a toast', () => {
    const addErrorToast = jest.fn();

    expect(
      rejectIfTooManyFiles({
        file: createFile({ name: 'notes.md', type: '' }),
        mimeType: 'text/markdown',
        currentFileCount: MAX_FILES_PER_MESSAGE,
        fileName: 'notes.md',
        addErrorToast,
        reportEvent,
      })
    ).toBe(true);
    expect(addErrorToast).toHaveBeenCalledWith({
      title: 'You can attach up to 10 files per message.',
      text: 'notes.md',
    });
    expect(reportEvent).toHaveBeenCalledWith(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
      reason: 'too_many',
      mime_type: 'text/markdown',
      file_size: 4,
    });
  });

  it('allows 10 files per message', () => {
    expect(MAX_FILES_PER_MESSAGE).toBe(10);
  });
});
