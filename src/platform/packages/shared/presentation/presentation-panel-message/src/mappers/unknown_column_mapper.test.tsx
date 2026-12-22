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
import { UnknownColumnError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { resolvePanelMessage } from '../resolve_panel_message';
import type { PanelMessageContext } from './types';

const reason = 'Found 1 problem\nline 1:51: Unknown column [host.name]';
const esError: IEsError = {
  statusCode: 400,
  message: 'verification_exception',
  attributes: { error: { type: 'verification_exception', reason } },
};

const createUnknownColumnError = (names: readonly string[], openInInspector = jest.fn()) =>
  new UnknownColumnError(esError, reason, openInInspector, names);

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

describe('mapUnknownColumn', () => {
  it('names a single missing field', () => {
    renderMessage(createUnknownColumnError(['host.name']));

    expect(screen.getByRole('heading', { name: 'Field not found' })).toBeInTheDocument();
    expect(screen.getByTestId('fieldNotFoundMessage-body')).toHaveTextContent(
      'This panel expects the host.name field. Check that the data source includes it and that the panel uses the right field.'
    );
  });

  it('keeps the title and uses the plural body for several missing fields', () => {
    renderMessage(createUnknownColumnError(['host.name', 'host.ip']));

    expect(screen.getByRole('heading', { name: 'Field not found' })).toBeInTheDocument();
    expect(screen.getByTestId('fieldNotFoundMessage-body')).toHaveTextContent(
      'This panel expects the host.name, host.ip fields. Check that the data source includes them and that the panel uses the right fields.'
    );
  });

  it('offers "View details" and the edit action', async () => {
    const openInInspector = jest.fn();
    const onEdit = jest.fn();
    renderMessage(createUnknownColumnError(['host.name'], openInInspector), {
      editAction: { label: 'Edit visualization', onClick: onEdit },
    });

    await userEvent.click(screen.getByRole('button', { name: 'View details' }));
    expect(openInInspector).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Edit visualization' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
