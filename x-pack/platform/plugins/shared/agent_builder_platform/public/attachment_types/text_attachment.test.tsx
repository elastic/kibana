/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AttachmentType, type TextAttachment } from '@kbn/agent-builder-common/attachments';
import { ActionButtonType, type ActionButton } from '@kbn/agent-builder-browser/attachments';
import { textAttachmentDefinition } from './text_attachment';

const mockDownloadFileAs = jest.fn();
jest.mock('@kbn/share-plugin/public', () => ({
  downloadFileAs: (...args: unknown[]) => mockDownloadFileAs(...args),
}));

const textAttachment = (description?: string, name?: string): TextAttachment => ({
  id: 'a1',
  type: AttachmentType.text,
  data: { content: 'hello', ...(name !== undefined ? { name } : {}) },
  ...(description !== undefined ? { description } : {}),
});

describe('textAttachmentDefinition.getLabel', () => {
  it('labels the attachment with its description', () => {
    expect(textAttachmentDefinition.getLabel(textAttachment('Investigation context'))).toBe(
      'Investigation context'
    );
  });

  it.each([undefined, ''])('falls back to "Text" when the description is %p', (description) => {
    expect(textAttachmentDefinition.getLabel(textAttachment(description))).toBe('Text');
  });

  it('labels a text file with its name', () => {
    expect(textAttachmentDefinition.getLabel(textAttachment(undefined, 'notes.md'))).toBe(
      'notes.md'
    );
  });

  it('prefers the file name over the description', () => {
    expect(
      textAttachmentDefinition.getLabel(textAttachment('Investigation context', 'notes.md'))
    ).toBe('notes.md');
  });
});

describe('textAttachmentDefinition.getActionButtons', () => {
  const CONTENT = '# Report\n\nSome text';
  const writeText = jest.fn();

  const getButtons = (name?: string): ActionButton[] =>
    textAttachmentDefinition.getActionButtons?.({
      attachment: {
        id: 'a1',
        type: AttachmentType.text,
        data: { content: CONTENT, ...(name !== undefined ? { name } : {}) },
      },
      isSidebar: false,
      isCanvas: false,
      updateOrigin: jest.fn(),
    }) ?? [];

  const getButton = (label: string, name?: string): ActionButton => {
    const button = getButtons(name).find((b) => b.label === label);
    if (!button) {
      throw new Error(`${label} button not found`);
    }
    return button;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(navigator, { clipboard: { writeText } });
  });

  it('shows Copy (secondary) first, then Download (primary)', () => {
    expect(getButtons().map(({ label, type, icon }) => ({ label, type, icon }))).toEqual([
      { label: 'Copy', type: ActionButtonType.SECONDARY, icon: 'copy' },
      { label: 'Download', type: ActionButtonType.PRIMARY, icon: 'download' },
    ]);
  });

  it('copies the content to the clipboard', async () => {
    await getButton('Copy').handler();

    expect(writeText).toHaveBeenCalledWith(CONTENT);
    expect(mockDownloadFileAs).not.toHaveBeenCalled();
  });

  it('downloads with the attachment name and a matching MIME type', async () => {
    await getButton('Download', 'report.md').handler();

    expect(mockDownloadFileAs).toHaveBeenCalledTimes(1);
    expect(mockDownloadFileAs).toHaveBeenCalledWith('report.md', {
      content: CONTENT,
      type: 'text/markdown',
    });
  });

  it('downloads attachment.txt when there is no name', async () => {
    await getButton('Download').handler();

    expect(mockDownloadFileAs).toHaveBeenCalledWith('attachment.txt', {
      content: CONTENT,
      type: 'text/plain',
    });
  });

  it('cleans an unsafe name before download', async () => {
    await getButton('Download', '../../etc/data.json').handler();

    expect(mockDownloadFileAs).toHaveBeenCalledWith('data.json', {
      content: CONTENT,
      type: 'application/json',
    });
  });
});
