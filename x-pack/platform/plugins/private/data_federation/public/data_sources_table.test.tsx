/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { fireEvent, render } from '@testing-library/react';

import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { DataSource } from '../common';
import { DataSourcesTable } from './data_sources_table';
import { docLinksMock } from './doc_links_mock';
import { loadHealthStatus } from './health_status';

jest.mock('./health_status', () => ({
  ...jest.requireActual('./health_status'),
  loadHealthStatus: jest.fn(() => new Promise(() => {})),
}));

const createDataSource = (name: string, type: DataSource['type'] | string): DataSource =>
  ({
    name,
    // Backend can return types the UI doesn't know about yet.
    type,
    description: '',
    settings: {},
  }) as unknown as DataSource;

const datasetsClient = { getFields: jest.fn() };

const renderTable = (props: Partial<React.ComponentProps<typeof DataSourcesTable>> = {}) =>
  render(
    <EuiProvider>
      <KibanaContextProvider services={{ docLinks: docLinksMock, datasetsClient }}>
        <DataSourcesTable
          dataSources={[createDataSource('ds1', 's3')]}
          selectedDataSources={[]}
          dataSetsCountByDataSource={new Map()}
          onSelectionChange={jest.fn()}
          onCreate={jest.fn()}
          onEdit={jest.fn()}
          onDelete={jest.fn()}
          onDeleteSelected={jest.fn()}
          onSetState={jest.fn()}
          {...props}
        />
      </KibanaContextProvider>
    </EuiProvider>
  );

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

  it('renders the loaded health status in the health column', async () => {
    jest.mocked(loadHealthStatus).mockResolvedValueOnce({ status: 'disabled' });

    const { getByRole, findByTestId } = renderTable({
      dataSources: [{ ...createDataSource('ds1', 's3'), state: 'closed' }],
    });

    expect(getByRole('columnheader', { name: 'Health' })).toBeInTheDocument();
    expect(await findByTestId('dataFederationHealth-disabled')).toHaveTextContent('Disabled');
    expect(loadHealthStatus).toHaveBeenLastCalledWith(
      { name: 'ds1', itemType: 'data_source', disabled: true },
      expect.any(AbortSignal),
      datasetsClient
    );
  });

  it('loads health as enabled for an open data source', async () => {
    renderTable({ dataSources: [{ ...createDataSource('ds1', 's3'), state: 'open' }] });

    expect(loadHealthStatus).toHaveBeenLastCalledWith(
      { name: 'ds1', itemType: 'data_source', disabled: false },
      expect.any(AbortSignal),
      datasetsClient
    );
  });

  it('calls onCreate when the add button is clicked', async () => {
    const onCreate = jest.fn();
    const { getByTestId } = renderTable({ onCreate });

    fireEvent.click(getByTestId('dataSetsCreateButton'));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('disables the edit action for a data source with an unsupported type', async () => {
    const onEdit = jest.fn();
    const { getAllByTestId } = renderTable({
      dataSources: [createDataSource('supported', 's3'), createDataSource('unsupported', 'http')],
      onEdit,
    });

    const editButtons = getAllByTestId('dataSetsEditButton');
    expect(editButtons).toHaveLength(2);

    expect(editButtons[0]).toBeEnabled();
    expect(editButtons[1]).toBeDisabled();

    fireEvent.click(editButtons[0]);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ name: 'supported' }));
  });

  it('disables the delete action when a data source has connected datasets', async () => {
    const onDelete = jest.fn();
    const { getAllByTestId } = renderTable({
      dataSources: [createDataSource('Source A', 's3'), createDataSource('Source B', 's3')],
      dataSetsCountByDataSource: new Map([
        ['Source A', 1],
        ['Source B', 0],
      ]),
      onDelete,
    });

    const deleteButtons = getAllByTestId('dataSetsDeleteIconButton');
    expect(deleteButtons).toHaveLength(2);

    expect(deleteButtons[0]).toBeDisabled();
    expect(deleteButtons[1]).toBeEnabled();

    fireEvent.click(deleteButtons[0]);
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(deleteButtons[1]);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ name: 'Source B' }));
  });

  describe('WHEN toggling a data source from the row actions', () => {
    it('SHOULD offer Close for an open data source and request a close', async () => {
      const onSetState = jest.fn();
      const item = { ...createDataSource('ds1', 's3'), state: 'open' as const };
      const { getByTestId, queryByTestId } = renderTable({ dataSources: [item], onSetState });

      expect(queryByTestId('dataSetsOpenIconButton')).not.toBeInTheDocument();
      fireEvent.click(getByTestId('dataSetsCloseIconButton'));
      expect(onSetState).toHaveBeenCalledWith([item], 'close');
    });

    it('SHOULD offer Open for a closed data source and request an open', async () => {
      const onSetState = jest.fn();
      const item = { ...createDataSource('ds1', 's3'), state: 'closed' as const };
      const { getByTestId, queryByTestId } = renderTable({ dataSources: [item], onSetState });

      expect(queryByTestId('dataSetsCloseIconButton')).not.toBeInTheDocument();
      fireEvent.click(getByTestId('dataSetsOpenIconButton'));
      expect(onSetState).toHaveBeenCalledWith([item], 'open');
    });

    it('SHOULD disable the toggle while a state change is in flight', async () => {
      const { getByTestId } = renderTable({ isUpdatingState: true });

      expect(getByTestId('dataSetsCloseIconButton')).toBeDisabled();
    });
  });

  describe('WHEN data sources are selected', () => {
    const openItem = { ...createDataSource('open_source', 's3'), state: 'open' as const };
    const closedItem = { ...createDataSource('closed_source', 's3'), state: 'closed' as const };

    const openBulkActionsMenu = (props: Partial<React.ComponentProps<typeof DataSourcesTable>>) => {
      const view = renderTable({ dataSources: [openItem, closedItem], ...props });
      fireEvent.click(view.getByTestId('dataSetsBulkActionsButton'));
      return view;
    };

    it('SHOULD let every data source be selected, including ones with datasets', async () => {
      const { getAllByRole } = renderTable({
        dataSources: [openItem, closedItem],
        dataSetsCountByDataSource: new Map([[openItem.name, 2]]),
      });

      const rowCheckboxes = getAllByRole('checkbox').filter((checkbox) =>
        checkbox.getAttribute('data-test-subj')?.startsWith('checkboxSelectRow')
      );
      expect(rowCheckboxes).toHaveLength(2);
      rowCheckboxes.forEach((checkbox) => expect(checkbox).toBeEnabled());
    });

    it('SHOULD show the manage button only when the selection is non-empty', async () => {
      const { queryByTestId } = renderTable({ dataSources: [openItem, closedItem] });

      expect(queryByTestId('dataSetsBulkActionsButton')).not.toBeInTheDocument();
    });

    it('SHOULD show a single manage button labeled with the selection count', async () => {
      const { getByTestId } = renderTable({
        dataSources: [openItem, closedItem],
        selectedDataSources: [openItem, closedItem],
      });

      expect(getByTestId('dataSetsBulkActionsButton')).toHaveTextContent('Manage 2 data sources');
    });

    it('SHOULD offer delete, close, and open for a mixed selection', async () => {
      const { getByTestId } = openBulkActionsMenu({ selectedDataSources: [openItem, closedItem] });

      expect(getByTestId('dataSetsBulkCloseButton')).toHaveTextContent('Close data sources');
      expect(getByTestId('dataSetsBulkOpenButton')).toHaveTextContent('Open data sources');
      expect(getByTestId('dataSetsDeleteButton')).toHaveTextContent('Delete data sources');
    });

    it('SHOULD omit open when every selected data source is open', async () => {
      const { getByTestId, queryByTestId } = openBulkActionsMenu({
        selectedDataSources: [openItem],
      });

      expect(getByTestId('dataSetsBulkCloseButton')).toHaveTextContent('Close data source');
      expect(queryByTestId('dataSetsBulkOpenButton')).not.toBeInTheDocument();
      expect(getByTestId('dataSetsDeleteButton')).toBeInTheDocument();
    });

    it('SHOULD omit close when every selected data source is closed', async () => {
      const { getByTestId, queryByTestId } = openBulkActionsMenu({
        selectedDataSources: [closedItem],
      });

      expect(getByTestId('dataSetsBulkOpenButton')).toBeInTheDocument();
      expect(queryByTestId('dataSetsBulkCloseButton')).not.toBeInTheDocument();
      expect(getByTestId('dataSetsDeleteButton')).toBeInTheDocument();
    });

    it('SHOULD open only the closed selected data sources', async () => {
      const onSetState = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedDataSources: [openItem, closedItem],
        onSetState,
      });

      fireEvent.click(getByTestId('dataSetsBulkOpenButton'));
      expect(onSetState).toHaveBeenCalledWith([closedItem], 'open');
    });

    it('SHOULD close only the open selected data sources', async () => {
      const onSetState = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedDataSources: [openItem, closedItem],
        onSetState,
      });

      fireEvent.click(getByTestId('dataSetsBulkCloseButton'));
      expect(onSetState).toHaveBeenCalledWith([openItem], 'close');
    });

    it('SHOULD request deleting every selected data source', async () => {
      const onDeleteSelected = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedDataSources: [openItem, closedItem],
        onDeleteSelected,
      });

      fireEvent.click(getByTestId('dataSetsDeleteButton'));
      expect(onDeleteSelected).toHaveBeenCalledWith([openItem, closedItem]);
    });

    it('SHOULD disable delete when a selected data source has datasets', async () => {
      const onDeleteSelected = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedDataSources: [openItem, closedItem],
        dataSetsCountByDataSource: new Map([[closedItem.name, 1]]),
        onDeleteSelected,
      });

      expect(getByTestId('dataSetsDeleteButton')).toBeDisabled();
      fireEvent.click(getByTestId('dataSetsDeleteButton'));
      expect(onDeleteSelected).not.toHaveBeenCalled();
    });
  });
});
