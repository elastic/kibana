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
import userEvent from '@testing-library/user-event';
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

  test('shows the data not found message instead of the error for missing data sources', async () => {
    const openInInspector = jest.fn();
    renderPanelError(
      new UnknownIndexError(esError, 'Unknown index [logs-a]', openInInspector, ['logs-a'])
    );

    expect(screen.getByTestId('dataSourceNotFoundMessage')).toHaveTextContent('logs-a');
    expect(screen.queryByTestId('errMessage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('viewEsErrorButton')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('dataSourceNotFoundMessage-viewDetails'));
    expect(openInInspector).toHaveBeenCalledTimes(1);
  });
});
