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
import { UnauthorizedIndexError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { resolvePanelMessage } from '../resolve_panel_message';
import type { PanelMessageContext } from './types';

const createUnauthorizedIndexError = (names: readonly string[], openInInspector = jest.fn()) => {
  const reason =
    'action [indices:data/read/esql/search_shards] is unauthorized for user [u] with effective roles [r] on indices [secret-a], this action is granted by the index privileges [read,all]';
  const esError: IEsError = {
    statusCode: 403,
    message: 'security_exception',
    attributes: { error: { type: 'security_exception', reason } },
  };

  return new UnauthorizedIndexError(esError, reason, openInInspector, names);
};

const renderMessage = (error: Error, context?: PanelMessageContext) => {
  const panelMessage = resolvePanelMessage(error, context);
  if (!panelMessage) throw new Error('Expected a panel message');

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage {...panelMessage} />
      </EuiThemeProvider>
    </I18nProvider>
  );
};

describe('mapUnauthorizedIndex', () => {
  it('names the data the user cannot read', () => {
    renderMessage(createUnauthorizedIndexError(['secret-a', 'secret-b']));

    expect(screen.getByRole('heading', { name: 'No access to some data' })).toBeInTheDocument();
    expect(screen.getByTestId('noDataAccessMessage-body')).toHaveTextContent(
      "You don't have permission to read secret-a, secret-b. Ask your administrator for access."
    );
  });

  it('is a warning', () => {
    expect(resolvePanelMessage(createUnauthorizedIndexError(['secret-a']))?.severity).toBe(
      'warning'
    );
  });

  it('only offers "View details", even when the user can edit the panel', async () => {
    const openInInspector = jest.fn();
    renderMessage(createUnauthorizedIndexError(['secret-a'], openInInspector), {
      editAction: { label: 'Edit visualization', onClick: jest.fn() },
    });

    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'View details' }));
    expect(openInInspector).toHaveBeenCalledTimes(1);
  });
});
