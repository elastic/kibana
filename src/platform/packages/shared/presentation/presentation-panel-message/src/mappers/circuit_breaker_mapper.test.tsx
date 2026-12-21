/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { CircuitBreakerError, EsError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { mapCircuitBreaker } from './circuit_breaker_mapper';

const REQUEST_REASON = '[request] Data too large, data for [int[]] would be [141540/138.2kb]';
const PARENT_REASON =
  '[parent] Data too large, data for [<http_request>] would be [123848638/118.1mb]';
const FIELDDATA_REASON =
  '[fielddata] Data too large, data for [message] would be [644245120/614.4mb]';

const esError: IEsError = {
  statusCode: 429,
  message: 'circuit_breaking_exception',
  attributes: { error: { type: 'circuit_breaking_exception', reason: REQUEST_REASON } },
};

/** Builds the error from the reason of each circuit breaker failure, as Elasticsearch words it. */
const createCircuitBreakerError = (reasons: readonly string[], openInInspector = jest.fn()) =>
  new CircuitBreakerError(
    esError,
    REQUEST_REASON,
    openInInspector,
    reasons.map((reason) => ({ type: 'circuit_breaking_exception', reason }))
  );

const renderMessage = (error = createCircuitBreakerError([REQUEST_REASON])) => {
  const panelMessage = mapCircuitBreaker(error);
  if (!panelMessage) throw new Error('Expected a panel message');

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage {...panelMessage} />
      </EuiThemeProvider>
    </I18nProvider>
  );
};

describe('mapCircuitBreaker', () => {
  it('returns undefined for other errors', () => {
    expect(mapCircuitBreaker(new Error('Something failed'))).toBeUndefined();
    expect(mapCircuitBreaker(new EsError(esError, 'Rejected', jest.fn()))).toBeUndefined();
  });

  it.each([
    ['the request breaker', REQUEST_REASON],
    ['the parent breaker', PARENT_REASON],
  ])('shows the message for %s', (_, reason) => {
    expect(mapCircuitBreaker(createCircuitBreakerError([reason]))).toEqual(
      expect.objectContaining({ 'data-test-subj': 'memoryLimitReachedMessage' })
    );
  });

  it('keeps the existing error for another breaker', () => {
    expect(mapCircuitBreaker(createCircuitBreakerError([FIELDDATA_REASON]))).toBeUndefined();
  });

  it('explains as a warning that Elasticsearch stopped the query', () => {
    renderMessage();

    expect(screen.getByTestId('memoryLimitReachedMessage')).toHaveAttribute(
      'data-severity',
      'warning'
    );
    expect(screen.getByRole('heading', { name: 'Memory limit reached' })).toBeInTheDocument();
    expect(screen.getByTestId('memoryLimitReachedMessage-body')).toHaveTextContent(
      'Elasticsearch stopped this query to avoid running out of memory. Try a shorter time range or more specific filters, or try again later.'
    );
    expect(screen.getByTestId('memoryLimitReachedMessage-body')).not.toHaveTextContent(
      REQUEST_REASON
    );
  });

  it('opens the inspector from "View details"', async () => {
    const openInInspector = jest.fn();
    renderMessage(createCircuitBreakerError([REQUEST_REASON], openInInspector));

    await userEvent.click(screen.getByRole('button', { name: 'View details' }));

    expect(openInInspector).toHaveBeenCalledTimes(1);
  });
});
