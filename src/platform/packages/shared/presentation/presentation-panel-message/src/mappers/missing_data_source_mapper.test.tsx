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
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { PanelMessage } from '../panel_message';
import { mapMissingDataSource } from './missing_data_source_mapper';

describe('mapMissingDataSource', () => {
  it('returns undefined for other errors', () => {
    expect(mapMissingDataSource(new Error('Something failed'))).toBeUndefined();
    expect(
      mapMissingDataSource(new SavedObjectNotFound({ type: 'dashboard', id: 'dash-1' }))
    ).toBeUndefined();
  });

  it('names the missing data views in the "Data view not found" copy', () => {
    const panelMessage = mapMissingDataSource(
      new SavedObjectNotFound({
        type: 'index-pattern',
        typeDisplayName: 'data view',
        id: 'id-a, id-b',
      })
    );
    if (!panelMessage) throw new Error('Expected a panel message');

    render(
      <I18nProvider>
        <EuiThemeProvider>
          <PanelMessage {...panelMessage} />
        </EuiThemeProvider>
      </I18nProvider>
    );

    expect(screen.getByRole('heading', { name: 'Data view not found' })).toBeInTheDocument();
    expect(screen.getByTestId('dataSourceNotFoundMessage-body')).toHaveTextContent(
      'This panel expects data from the id-a, id-b data views. Check that these data views look correct, then try again.'
    );
    expect(screen.getByTestId('dataSourceNotFoundMessage-body')).not.toHaveTextContent(
      'receive data'
    );
  });
});
