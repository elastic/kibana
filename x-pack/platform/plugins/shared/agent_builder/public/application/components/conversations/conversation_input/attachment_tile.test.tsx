/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render as rtlRender, screen } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { AttachmentTile } from './attachment_tile';

const render = (ui: React.ReactElement) => rtlRender(<EuiThemeProvider>{ui}</EuiThemeProvider>);

const CONTENT = '.agentBuilderAttachmentTileContent';

describe('AttachmentTile', () => {
  it('hides the content when the remove button shows, on hover and on focus', () => {
    render(
      <AttachmentTile attachmentId="a1" onRemoveAttachment={jest.fn()} hideContentOnHover>
        content
      </AttachmentTile>
    );

    const tile = screen.getByTestId('agentBuilderAttachmentPill-a1');

    expect(tile).toHaveStyleRule('opacity', '0', { target: `:hover ${CONTENT}` });
    expect(tile).toHaveStyleRule('opacity', '0', { target: `:focus-within ${CONTENT}` });
  });

  it('keeps the content when it is not asked to hide', () => {
    render(
      <AttachmentTile attachmentId="a1" onRemoveAttachment={jest.fn()}>
        content
      </AttachmentTile>
    );

    expect(screen.getByTestId('agentBuilderAttachmentPill-a1')).not.toHaveStyleRule(
      'opacity',
      '0',
      {
        target: `:hover ${CONTENT}`,
      }
    );
  });
});
