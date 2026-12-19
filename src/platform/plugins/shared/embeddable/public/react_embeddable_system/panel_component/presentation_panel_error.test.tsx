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
import { CircuitBreakerError, UnknownIndexError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PresentationPanelError } from './presentation_panel_error';
import type { DefaultPresentationPanelApi } from './types';

const esError: IEsError = {
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason: 'Unknown index [logs-a]' } },
};

const renderPanelError = (error: Error, api: DefaultPresentationPanelApi = { uuid: 'test' }) =>
  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PresentationPanelError error={error} api={api} />
      </EuiThemeProvider>
    </I18nProvider>
  );

const createCircuitBreakerError = (breakerName = 'request') => {
  const breakerCause = {
    type: 'circuit_breaking_exception',
    reason: `[${breakerName}] Data too large`,
  };
  return new CircuitBreakerError(
    { statusCode: 429, message: breakerCause.type, attributes: { error: breakerCause } },
    breakerCause.reason,
    jest.fn(),
    [breakerCause]
  );
};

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

  describe('when Elasticsearch stops the search with a circuit breaker', () => {
    test('refreshes the parent from the panel message when the parent can refresh', async () => {
      const forceRefresh = jest.fn();
      renderPanelError(createCircuitBreakerError(), { uuid: 'test', parentApi: { forceRefresh } });

      await userEvent.click(screen.getByRole('button', { name: 'Refresh dashboard' }));

      expect(forceRefresh).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('errMessage')).not.toBeInTheDocument();
    });

    test('shows the panel message without a refresh action when the parent cannot refresh', () => {
      renderPanelError(createCircuitBreakerError(), { uuid: 'test', parentApi: {} });

      expect(screen.getByTestId('memoryLimitReachedMessage')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Refresh dashboard' })).not.toBeInTheDocument();
    });

    test('keeps the existing error for a breaker that is not a memory limit of the search', () => {
      renderPanelError(createCircuitBreakerError('fielddata'), {
        uuid: 'test',
        parentApi: { forceRefresh: jest.fn() },
      });

      expect(screen.getByTestId('errMessage')).toHaveTextContent('Data too large');
      expect(screen.queryByTestId('memoryLimitReachedMessage')).not.toBeInTheDocument();
    });
  });
});
