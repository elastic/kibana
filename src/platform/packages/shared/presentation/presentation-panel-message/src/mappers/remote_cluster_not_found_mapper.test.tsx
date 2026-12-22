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
import { EsError, RemoteClusterNotFoundError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import type { PanelMessageContext } from './types';
import { mapRemoteClusterNotFound } from './remote_cluster_not_found_mapper';

const REASON = 'no such remote cluster: [remote_cluster]';

const esError: IEsError = {
  statusCode: 404,
  message: 'no_such_remote_cluster_exception',
  attributes: {
    error: { type: 'no_such_remote_cluster_exception', reason: REASON },
  },
};

const createRemoteClusterNotFoundError = () =>
  new RemoteClusterNotFoundError(esError, REASON, jest.fn(), 'remote_cluster');

const renderMessage = (error: Error, context?: PanelMessageContext) => {
  const panelMessage = mapRemoteClusterNotFound(error, context);
  if (!panelMessage) throw new Error('Expected a panel message');

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage {...panelMessage} />
      </EuiThemeProvider>
    </I18nProvider>
  );
};

describe('mapRemoteClusterNotFound', () => {
  it('returns undefined for other errors', () => {
    expect(mapRemoteClusterNotFound(new Error('Something failed'))).toBeUndefined();
    expect(mapRemoteClusterNotFound(new EsError(esError, REASON, jest.fn()))).toBeUndefined();
  });

  it('names the remote cluster in an error message', () => {
    renderMessage(createRemoteClusterNotFoundError());

    expect(screen.getByRole('heading', { name: 'Remote cluster not found' })).toBeInTheDocument();
    expect(screen.getByTestId('remoteClusterNotFoundMessage-body')).toHaveTextContent(
      'This panel expects data from the remote_cluster remote cluster. Make sure this remote cluster is set up, or edit the panel to use another data source.'
    );
    expect(screen.getByTestId('remoteClusterNotFoundMessage')).toHaveAttribute(
      'data-severity',
      'error'
    );
  });

  it('shows the edit action as a button, next to "View details"', async () => {
    const onClick = jest.fn();
    renderMessage(createRemoteClusterNotFoundError(), {
      editAction: { label: 'Edit visualization', onClick },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Edit visualization' }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'View details' })).toBeInTheDocument();
  });
});
