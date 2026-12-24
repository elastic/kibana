/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { coreMock } from '@kbn/core/public/mocks';
import { AttachmentType, type ImageAttachmentData } from '@kbn/agent-builder-common/attachments';
import { createImageAttachmentDefinition } from './image_attachment';

jest.mock('@kbn/agent-builder-plugin/public', () => ({
  getChatFilePath: jest.requireActual('@kbn/agent-builder-plugin/common/chat_files')
    .getChatFilePath,
}));

const data: ImageAttachmentData = { file_id: 'file-abc', name: 'shot.png', mime_type: 'image/png' };
const attachment = { id: 'a-1', type: AttachmentType.image, data };

describe('image attachment definition', () => {
  const { http } = coreMock.createStart({ basePath: '/s/space' });
  const definition = createImageAttachmentDefinition({ http });

  it('loads the thumbnail from the chat files route of the conversation', () => {
    expect(definition.getThumbnail?.(attachment, { conversationId: 'c1' })).toBe(
      '/s/space/internal/agent_builder/chat_files/file-abc?elasticInternalOrigin=true&conversation_id=c1'
    );
  });

  it('loads the thumbnail without a conversation in a new chat', () => {
    expect(definition.getThumbnail?.(attachment)).toBe(
      '/s/space/internal/agent_builder/chat_files/file-abc?elasticInternalOrigin=true'
    );
  });

  it('has no thumbnail without a file id', () => {
    expect(
      definition.getThumbnail?.({ ...attachment, data: { ...attachment.data, file_id: '' } })
    ).toBeUndefined();
  });

  it('renders the inline image from the conversation', () => {
    render(
      <EuiThemeProvider>
        {definition.renderInlineContent?.({ attachment, isSidebar: false, conversationId: 'c1' })}
      </EuiThemeProvider>
    );

    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      '/s/space/internal/agent_builder/chat_files/file-abc?elasticInternalOrigin=true&conversation_id=c1'
    );
  });
});
