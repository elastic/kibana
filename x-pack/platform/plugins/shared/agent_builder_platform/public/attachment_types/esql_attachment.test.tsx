/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import { EuiProvider, useEuiTheme } from '@elastic/eui';
import { AttachmentType, type EsqlAttachment } from '@kbn/agent-builder-common/attachments';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { createEsqlAttachmentDefinition } from './esql_attachment';

// In Jest, `@elastic/eui` is a fake version without styles. Use the real one to check colors.
jest.mock('@elastic/eui', () => jest.requireActual('@elastic/eui/lib'));

const attachment: EsqlAttachment = {
  id: 'esql-1',
  type: AttachmentType.esql,
  data: { query: 'FROM logs | LIMIT 10' },
};

const definition = createEsqlAttachmentDefinition({
  locators: sharePluginMock.createStartContract().url.locators,
});

describe('createEsqlAttachmentDefinition.renderInlineContent', () => {
  it('shows the query with line numbers on the plain background', () => {
    const {
      result: {
        current: { euiTheme },
      },
    } = renderHook(() => useEuiTheme(), { wrapper: EuiProvider });

    render(<>{definition.renderInlineContent?.({ attachment, isSidebar: false })}</>, {
      wrapper: EuiProvider,
    });

    const codeBlock = screen.getByText('esql code block:').closest('.euiCodeBlock');
    expect(codeBlock).toHaveTextContent('FROM logs | LIMIT 10');
    expect(codeBlock?.querySelector('[data-line-number="1"]')).toBeInTheDocument();
    expect(codeBlock).toHaveStyle({ backgroundColor: euiTheme.colors.backgroundBasePlain });
  });
});
