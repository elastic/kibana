/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render } from '@testing-library/react';
import { createMemoryHistory } from 'history';

import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { Router } from '@kbn/shared-ux-router';
import type { DataSource } from '../common';
import { getDatasetsPathForDataSource } from './app_paths';
import { DataSourcesTable } from './data_sources_table';
import { docLinksMock } from './doc_links_mock';

const createDataSource = (name: string, type: DataSource['type'] | string): DataSource =>
  ({
    name,
    // Backend can return types the UI doesn't know about yet.
    type,
    description: '',
    settings: {},
  }) as unknown as DataSource;

describe('DataSourcesTable', () => {
  const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    const [first] = args;
    if (typeof first === 'string' && first.includes('Detected not recommended unit')) {
      return;
    }
  });

  afterAll(() => {
    consoleWarnSpy.mockRestore();
  });

  it('calls onCreate when the add button is clicked', async () => {
    const onCreate = jest.fn();

    const { getByTestId } = render(
      <EuiProvider>
        <Router history={createMemoryHistory()}>
          <KibanaContextProvider services={{ docLinks: docLinksMock }}>
            <DataSourcesTable
              dataSources={[createDataSource('ds1', 's3')]}
              selectedDataSources={[]}
              dataSetsCountByDataSource={new Map()}
              onSelectionChange={jest.fn()}
              onCreate={onCreate}
              onEdit={jest.fn()}
              onDelete={jest.fn()}
              onDeleteSelected={jest.fn()}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );

    fireEvent.click(getByTestId('dataSetsCreateButton'));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('disables the edit action for a data source with an unsupported type', async () => {
    const onEdit = jest.fn();

    const { getAllByTestId, getByTestId } = render(
      <EuiProvider>
        <Router history={createMemoryHistory()}>
          <KibanaContextProvider services={{ docLinks: docLinksMock }}>
            <DataSourcesTable
              dataSources={[
                createDataSource('supported', 's3'),
                createDataSource('unsupported', 'http'),
              ]}
              selectedDataSources={[]}
              dataSetsCountByDataSource={new Map()}
              onSelectionChange={jest.fn()}
              onCreate={jest.fn()}
              onEdit={onEdit}
              onDelete={jest.fn()}
              onDeleteSelected={jest.fn()}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );

    const actionButtons = getAllByTestId('dataSetsActionsButton');
    expect(actionButtons).toHaveLength(2);

    // The menu of the previously opened row can still be animating out, so use the last match.
    fireEvent.click(actionButtons[1]);
    expect(getByTestId('dataSetsEditButton')).toBeDisabled();

    fireEvent.click(actionButtons[0]);
    const editItems = getAllByTestId('dataSetsEditButton');
    expect(editItems[editItems.length - 1]).toBeEnabled();
    fireEvent.click(editItems[editItems.length - 1]);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ name: 'supported' }));
  });

  it('disables the delete action when a data source has connected datasets', async () => {
    const onDelete = jest.fn();

    const dataSetsCountByDataSource = new Map<string, number>([
      ['Source A', 1],
      ['Source B', 0],
    ]);

    const { getAllByTestId, getByTestId, getByText } = render(
      <EuiProvider>
        <Router history={createMemoryHistory()}>
          <KibanaContextProvider services={{ docLinks: docLinksMock }}>
            <DataSourcesTable
              dataSources={[createDataSource('Source A', 's3'), createDataSource('Source B', 's3')]}
              selectedDataSources={[]}
              dataSetsCountByDataSource={dataSetsCountByDataSource}
              onSelectionChange={jest.fn()}
              onCreate={jest.fn()}
              onEdit={jest.fn()}
              onDelete={onDelete}
              onDeleteSelected={jest.fn()}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );

    const actionButtons = getAllByTestId('dataSetsActionsButton');
    expect(actionButtons).toHaveLength(2);

    // The menu of the previously opened row can still be animating out, so use the last match.
    fireEvent.click(actionButtons[0]);
    expect(getByTestId('dataSetsDeleteIconButton')).toBeDisabled();

    fireEvent.click(actionButtons[1]);
    const deleteItems = getAllByTestId('dataSetsDeleteIconButton');
    expect(deleteItems[deleteItems.length - 1]).toBeEnabled();
    fireEvent.click(deleteItems[deleteItems.length - 1]);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ name: 'Source B' }));

    const rowA = getByText('Source A').closest('tr') as HTMLElement;
    const rowB = getByText('Source B').closest('tr') as HTMLElement;

    const checkboxA = rowA.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const checkboxB = rowB.querySelector('input[type="checkbox"]') as HTMLInputElement;

    expect(checkboxA).toBeEnabled();
    expect(checkboxB).toBeEnabled();
  });

  it('shows bulk delete when selection is non-empty and calls onDeleteSelected', async () => {
    const onDeleteSelected = jest.fn();
    const selectedDataSources = [createDataSource('selected', 's3')];

    const { getByTestId } = render(
      <EuiProvider>
        <Router history={createMemoryHistory()}>
          <KibanaContextProvider services={{ docLinks: docLinksMock }}>
            <DataSourcesTable
              dataSources={[...selectedDataSources, createDataSource('other', 's3')]}
              selectedDataSources={selectedDataSources}
              dataSetsCountByDataSource={new Map()}
              onSelectionChange={jest.fn()}
              onCreate={jest.fn()}
              onEdit={jest.fn()}
              onDelete={jest.fn()}
              onDeleteSelected={onDeleteSelected}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );

    fireEvent.click(getByTestId('dataSetsManageButton'));
    fireEvent.click(getByTestId('dataSetsManageButtonDelete'));
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);
    expect(onDeleteSelected).toHaveBeenCalledWith(selectedDataSources);
  });

  it('hides bulk delete when a selected data source has connected datasets', () => {
    const selectedDataSources = [
      createDataSource('Source A', 's3'),
      createDataSource('Source B', 's3'),
    ];

    const { getByTestId, queryByTestId } = render(
      <EuiProvider>
        <Router history={createMemoryHistory()}>
          <KibanaContextProvider services={{ docLinks: docLinksMock }}>
            <DataSourcesTable
              dataSources={selectedDataSources}
              selectedDataSources={selectedDataSources}
              dataSetsCountByDataSource={new Map([['Source A', 1]])}
              onSelectionChange={jest.fn()}
              onCreate={jest.fn()}
              onEdit={jest.fn()}
              onDelete={jest.fn()}
              onDeleteSelected={jest.fn()}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );

    fireEvent.click(getByTestId('dataSetsManageButton'));
    expect(getByTestId('dataSetsManageButtonClose')).toBeInTheDocument();
    expect(queryByTestId('dataSetsManageButtonDelete')).not.toBeInTheDocument();
  });

  describe('datasets count', () => {
    const renderWithCounts = (counts: Map<string, number>) => {
      const history = createMemoryHistory({ initialEntries: ['/data_sources'] });
      const view = render(
        <EuiProvider>
          <Router history={history}>
            <KibanaContextProvider services={{ docLinks: docLinksMock }}>
              <DataSourcesTable
                dataSources={[
                  createDataSource('with sets & chars', 's3'),
                  createDataSource('no-sets', 's3'),
                ]}
                selectedDataSources={[]}
                dataSetsCountByDataSource={counts}
                onSelectionChange={jest.fn()}
                onCreate={jest.fn()}
                onEdit={jest.fn()}
                onDelete={jest.fn()}
                onDeleteSelected={jest.fn()}
              />
            </KibanaContextProvider>
          </Router>
        </EuiProvider>
      );
      return { ...view, history };
    };

    it('links a non-zero count to the datasets tab filtered to the data source', () => {
      const { getByTestId, queryAllByTestId, history } = renderWithCounts(
        new Map([['with sets & chars', 2]])
      );

      const link = getByTestId('dataSetsColDataSetsCountLink');
      expect(link).toHaveTextContent('2');
      expect(queryAllByTestId('dataSetsColDataSetsCountLink')).toHaveLength(1);

      fireEvent.click(link);
      expect(history.location.pathname).toBe('/datasets');
      expect(`${history.location.pathname}${history.location.search}`).toBe(
        getDatasetsPathForDataSource('with sets & chars')
      );
      expect(new URLSearchParams(history.location.search).get('dataSource')).toBe(
        'with sets & chars'
      );
    });

    it('renders a zero count as plain text instead of a link', () => {
      const { queryByTestId, getAllByTestId } = renderWithCounts(new Map());

      expect(queryByTestId('dataSetsColDataSetsCountLink')).not.toBeInTheDocument();
      getAllByTestId('dataSetsColDataSetsCount').forEach((cell) =>
        expect(cell).toHaveTextContent('0')
      );
    });
  });
});
