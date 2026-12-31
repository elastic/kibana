/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { AttachmentType, type TextAttachment } from '@kbn/agent-builder-common/attachments';
import { downloadFileAs } from '@kbn/share-plugin/public';
import { textAttachmentDefinition } from './text_attachment';

jest.mock('@kbn/share-plugin/public', () => ({ downloadFileAs: jest.fn() }));
// In Jest, `@elastic/eui` is a fake version without styles. Use the real one to check colors.
jest.mock('@elastic/eui', () => jest.requireActual('@elastic/eui/lib'));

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
  const getButtons = (name?: string) =>
    textAttachmentDefinition.getActionButtons?.({
      attachment: textAttachment(undefined, name),
      isSidebar: false,
      isCanvas: false,
      updateOrigin: jest.fn(),
    }) ?? [];

  beforeEach(() => {
    jest.mocked(downloadFileAs).mockClear();
  });

  it('has Copy as the main action and Download next to it', () => {
    expect(getButtons().map(({ label, type }) => [label, type])).toEqual([
      ['Copy', 'primary'],
      ['Download', 'secondary'],
    ]);
  });

  it('downloads the content with the name of the attachment', async () => {
    const [, download] = getButtons('report.md');

    await download.handler?.();

    expect(downloadFileAs).toHaveBeenCalledWith('report.md', {
      content: 'hello',
      type: 'text/markdown',
    });
  });

  it('downloads attachment.txt when the attachment has no name', async () => {
    const [, download] = getButtons();

    await download.handler?.();

    expect(downloadFileAs).toHaveBeenCalledWith('attachment.txt', {
      content: 'hello',
      type: 'text/plain',
    });
  });
});

describe('textAttachmentDefinition.renderInlineContent', () => {
  it('shows the text on the plain background', () => {
    const {
      result: {
        current: { euiTheme },
      },
    } = renderHook(() => useEuiTheme(), { wrapper: EuiProvider });

    render(
      <>
        {textAttachmentDefinition.renderInlineContent?.({
          attachment: textAttachment(),
          isSidebar: false,
        })}
      </>,
      { wrapper: EuiProvider }
    );

    const codeBlock = screen.getByText('text code block:').closest('.euiCodeBlock');
    expect(codeBlock).toHaveTextContent('hello');
    expect(codeBlock).toHaveStyle({ backgroundColor: euiTheme.colors.backgroundBasePlain });
  });
});
