/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import { EXTERNAL_SOURCE_TYPES } from '@kbn/alerting-v2-schemas';
import type { ImportListItem } from '../../hooks/use_fetch_imports';
import { filterImportsByName, ImportsTable } from './imports_table';

jest.mock('@kbn/core-di-browser', () => ({
  CoreStart: (key: string) => key,
  useService: () => httpServiceMock.createStartContract(),
}));

const items: ImportListItem[] = [
  { id: 'source-1', name: 'Production Datadog', type: 'datadog', connectorId: 'connector-1' },
  { id: 'source-2', name: 'Staging', type: 'datadog', connectorId: 'connector-2' },
];

describe('ImportsTable', () => {
  it('shows the type under the name of each import', () => {
    render(
      <I18nProvider>
        <ImportsTable isLoading={false} items={items} />
      </I18nProvider>
    );

    const nameCell = screen.getByText('Production Datadog').closest('td');
    expect(nameCell).not.toBeNull();
    expect(
      within(nameCell as HTMLElement).getByTestId('importType-source-1')
    ).toHaveTextContent('Datadog');
    expect(screen.queryByRole('columnheader', { name: 'Type' })).not.toBeInTheDocument();
  });

  it.each(EXTERNAL_SOURCE_TYPES)('shows a label for the %s type', (type) => {
    render(
      <I18nProvider>
        <ImportsTable
          isLoading={false}
          items={[{ id: 'source', name: 'Source', type, connectorId: 'connector' }]}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId('importType-source').textContent?.trim()).toBeTruthy();
  });

  it('offers one action per import: copying the webhook URL', () => {
    render(
      <I18nProvider>
        <ImportsTable isLoading={false} items={items} />
      </I18nProvider>
    );

    expect(screen.getAllByRole('button', { name: 'Copy webhook URL' })).toHaveLength(2);
    expect(screen.getByTestId('importCopyWebhookUrlAction-source-1')).toBeInTheDocument();
    expect(screen.getByTestId('importCopyWebhookUrlAction-source-2')).toBeInTheDocument();
  });
});

describe('filterImportsByName', () => {
  it('returns every import for a blank search', () => {
    expect(filterImportsByName(items, '  ')).toEqual(items);
  });

  it('matches the name case-insensitively', () => {
    expect(filterImportsByName(items, 'PROD')).toEqual([items[0]]);
  });

  it('does not match on the type', () => {
    expect(filterImportsByName(items, 'datadog')).toEqual([items[0]]);
  });
});
