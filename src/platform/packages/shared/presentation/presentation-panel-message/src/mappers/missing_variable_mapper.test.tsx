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
import { EuiThemeProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { EsError, MissingVariableError } from '@kbn/search-errors';
import type { IEsError } from '@kbn/search-errors';
import { PanelMessage } from '../panel_message';
import { mapMissingVariable } from './missing_variable_mapper';

const esError: IEsError = {
  statusCode: 400,
  message: 'parsing_exception',
  attributes: {
    error: { type: 'parsing_exception', reason: 'Unknown query parameter [region]' },
  },
};

const renderMessage = (error: Error) => {
  const panelMessage = mapMissingVariable(error);
  if (!panelMessage) throw new Error('Expected a panel message');

  render(
    <I18nProvider>
      <EuiThemeProvider>
        <PanelMessage {...panelMessage} />
      </EuiThemeProvider>
    </I18nProvider>
  );
};

const createError = (variables: { unbound?: string[]; empty?: string[] }) =>
  new MissingVariableError(esError, 'message', jest.fn(), {
    unbound: variables.unbound ?? [],
    empty: variables.empty ?? [],
  });

describe('mapMissingVariable', () => {
  it('returns undefined for other errors', () => {
    expect(mapMissingVariable(new Error('Something failed'))).toBeUndefined();
    expect(mapMissingVariable(new EsError(esError, 'Unknown column', jest.fn()))).toBeUndefined();
  });

  describe('when a control has no selection', () => {
    it('asks for a value for a single control', () => {
      renderMessage(createError({ empty: ['region'] }));

      expect(screen.getByTestId('missingVariableIllustration')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Waiting for a control value' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Select a value for the region control to load this panel/)
      ).toBeInTheDocument();
    });

    it('asks for a value for each of several controls', () => {
      renderMessage(createError({ empty: ['region', 'host'] }));

      expect(
        screen.getByRole('heading', { name: 'Waiting for control values' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Select a value for the region, host controls to load this panel/)
      ).toBeInTheDocument();
    });
  });

  describe('when no control provides a variable', () => {
    it('names the variable and does not ask for a selection', () => {
      renderMessage(createError({ unbound: ['region'] }));

      expect(screen.getByRole('heading', { name: 'Control not found' })).toBeInTheDocument();
      expect(screen.getByTestId('missingControlMessage-body')).toHaveTextContent(
        "This panel's query uses ?region, but no control provides that variable to this panel."
      );
      expect(screen.queryByTestId('missingVariableIllustration')).not.toBeInTheDocument();
    });

    it('names several variables', () => {
      renderMessage(createError({ unbound: ['region', 'host'] }));

      expect(screen.getByRole('heading', { name: 'Controls not found' })).toBeInTheDocument();
      expect(screen.getByTestId('missingControlMessage-body')).toHaveTextContent(
        "This panel's query uses ?region, ?host, but no control provides those variables to this panel."
      );
    });

    it('is reported before a control that has no selection', () => {
      renderMessage(createError({ unbound: ['region'], empty: ['host'] }));

      expect(screen.getByRole('heading', { name: 'Control not found' })).toBeInTheDocument();
    });
  });
});
