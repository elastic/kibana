/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { UnknownIndexError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PresentationPanelError } from './presentation_panel_error';

const esError: IEsError = {
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason: 'Unknown index [logs-a]' } },
};

const renderPanelError = (error: Error) =>
  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PresentationPanelError error={error} api={{ uuid: 'test' }} />
      </EuiThemeProvider>
    </I18nProvider>
  );

describe('PresentationPanelError', () => {
  test('should display error', async () => {
    render(
      <EuiThemeProvider>
        <PresentationPanelError error={new Error('Simulated error')} />
      </EuiThemeProvider>
    );
    await waitFor(() => screen.getByTestId('errorMessageMarkdown'));
  });

  test('should display error with empty message', async () => {
    render(
      <EuiThemeProvider>
        <PresentationPanelError error={new Error('')} />
      </EuiThemeProvider>
    );
    await waitFor(() => screen.getByTestId('errorMessageMarkdown'));
  });

  test('shows the panel message instead of the error when the error has one', () => {
    renderPanelError(
      new UnknownIndexError(esError, 'Unknown index [logs-a]', jest.fn(), ['logs-a'])
    );

    expect(screen.getByTestId('dataSourceNotFoundMessage')).toBeInTheDocument();
    expect(screen.queryByTestId('errMessage')).not.toBeInTheDocument();
  });
});
