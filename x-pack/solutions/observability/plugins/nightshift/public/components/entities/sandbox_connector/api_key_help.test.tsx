/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ApiKeyHelp, CREATE_API_KEY_SNIPPET } from './api_key_help';

describe('ApiKeyHelp', () => {
  it('explains how to create a read-only API key', () => {
    render(
      <I18nProvider>
        <ApiKeyHelp />
      </I18nProvider>
    );

    expect(
      screen.getByRole('heading', { name: 'Create an Elasticsearch API key' })
    ).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftApiKeyHelpSnippet')).toHaveTextContent(
      'POST /_security/api_key'
    );
  });

  it('ships a valid request body', () => {
    const [requestLine, ...body] = CREATE_API_KEY_SNIPPET.split('\n');

    expect(requestLine).toBe('POST /_security/api_key');
    expect(JSON.parse(body.join('\n'))).toEqual({
      name: 'elasticsearch-connector-read-only',
      role_descriptors: {
        elasticsearch_read_only: {
          cluster: [],
          indices: [
            {
              names: ['logs-*', 'metrics-*', 'traces-*'],
              privileges: ['read', 'view_index_metadata'],
              allow_restricted_indices: false,
            },
          ],
        },
      },
    });
  });
});
