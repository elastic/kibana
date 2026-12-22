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
import { EsError, UnknownColumnError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { resolvePanelMessage } from '../resolve_panel_message';
import type { PanelMessageContext } from './types';
import { mapUnknownColumn } from './unknown_column_mapper';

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
  it('returns undefined for other errors', () => {
    expect(mapUnknownColumn(new Error('Something failed'))).toBeUndefined();
    expect(mapUnknownColumn(new EsError(esError, reason, jest.fn()))).toBeUndefined();
  });

  it('is a warning', () => {
    expect(mapUnknownColumn(createUnknownColumnError(['host.name']))?.severity).toBe('warning');
  });

  it('names a single missing field', () => {
    renderMessage(createUnknownColumnError(['host.name']));

    expect(screen.getByRole('heading', { name: 'Field not found' })).toBeInTheDocument();
    expect(screen.getByTestId('fieldNotFoundMessage-body')).toHaveTextContent(
      "Elasticsearch couldn't find host.name. Check that your data includes it and that the query uses the right name."
    );
  });

  it('uses the plural title and body for several missing fields', () => {
    renderMessage(createUnknownColumnError(['host.name', 'host.ip']));

    expect(screen.getByRole('heading', { name: '2 fields not found' })).toBeInTheDocument();
    expect(screen.getByTestId('fieldNotFoundMessage-body')).toHaveTextContent(
      "Elasticsearch couldn't find host.name, host.ip. Check that your data includes them and that the query uses the right names."
    );
  });

  it('counts every missing field in the title, and hides the names after the second one behind a tooltip', async () => {
    renderMessage(createUnknownColumnError(['field-a', 'field-b', 'field-c', 'field-d']));

    expect(screen.getByRole('heading', { name: '4 fields not found' })).toBeInTheDocument();
    expect(screen.getByTestId('fieldNotFoundMessage-body')).toHaveTextContent(
      "Elasticsearch couldn't find field-a, field-b, and 2 more."
    );

    await userEvent.hover(screen.getByText('2 more'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('field-c, field-d');
  });

  it('opens the inspector from "View details"', async () => {
    const openInInspector = jest.fn();
    renderMessage(createUnknownColumnError(['host.name'], openInInspector));

    await userEvent.click(screen.getByRole('button', { name: 'View details' }));

    expect(openInInspector).toHaveBeenCalledTimes(1);
  });

  it('shows the edit action as a button, next to "View details"', async () => {
    const onClick = jest.fn();
    renderMessage(createUnknownColumnError(['host.name']), {
      editAction: { label: 'Edit visualization', onClick },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Edit visualization' }));

    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'View details' })).toBeInTheDocument();
  });

  it('offers only "View details" when the panel cannot be edited', () => {
    renderMessage(createUnknownColumnError(['host.name']));

    expect(screen.queryByRole('button', { name: 'Edit visualization' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View details' })).toBeInTheDocument();
  });
});
