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
import { EsError, UnknownIndexError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { mapUnknownIndex } from './unknown_index_mapper';

const esError: IEsError = {
  statusCode: 400,
  message: 'verification_exception',
  attributes: {
    error: { type: 'verification_exception', reason: 'Unknown index [logs-a]' },
  },
};

const createUnknownIndexError = (names: readonly string[], openInInspector = jest.fn()) =>
  new UnknownIndexError(esError, 'Unknown index [logs-a]', openInInspector, names);

const renderMessage = (error: Error) => {
  const panelMessage = mapUnknownIndex(error);
  if (!panelMessage) throw new Error('Expected a panel message');

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage {...panelMessage} />
      </EuiThemeProvider>
    </I18nProvider>
  );
};

describe('mapUnknownIndex', () => {
  it('returns undefined for other errors', () => {
    expect(mapUnknownIndex(new Error('Something failed'))).toBeUndefined();
    expect(mapUnknownIndex(new EsError(esError, 'Unknown column', jest.fn()))).toBeUndefined();
  });

  it('names a single missing data source', () => {
    renderMessage(createUnknownIndexError(['logs-a']));

    expect(screen.getByRole('heading', { name: 'Data source not found' })).toBeInTheDocument();
    expect(screen.getByTestId('dataSourceNotFoundMessage-body')).toHaveTextContent(
      'This panel expects data from the logs-a data source. Check that this data source looks correct'
    );
  });

  it('names two missing data sources', () => {
    renderMessage(createUnknownIndexError(['logs-a', 'logs-b']));

    expect(screen.getByTestId('dataSourceNotFoundMessage-body')).toHaveTextContent(
      'This panel expects data from the logs-a, logs-b data sources. Check that these data sources look correct'
    );
  });

  it('hides the names after the second one behind a tooltip', async () => {
    renderMessage(createUnknownIndexError(['logs-a', 'logs-b', 'logs-c', 'logs-d']));

    expect(screen.getByTestId('dataSourceNotFoundMessage-body')).toHaveTextContent(
      'This panel expects data from the logs-a, logs-b, and 2 more data sources.'
    );

    await userEvent.hover(screen.getByText('2 more'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('logs-c, logs-d');
  });

  it('opens the inspector from "View details"', async () => {
    const openInInspector = jest.fn();
    renderMessage(createUnknownIndexError(['logs-a'], openInInspector));

    await userEvent.click(screen.getByRole('button', { name: 'View details' }));

    expect(openInInspector).toHaveBeenCalledTimes(1);
  });
});
