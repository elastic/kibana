/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render } from '@testing-library/react';
import { createMemoryHistory } from 'history';

import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { Router } from '@kbn/shared-ux-router';
import type { DataSetWithName } from '../common';
import { CREATE_DATASET_PATH, getEditDatasetPath } from './app_paths';
import type { DataSetListRow } from './datasets_table';
import { DatasetsTable } from './datasets_table';
import { docLinksMock } from './doc_links_mock';
import { loadHealthStatus } from './health_status';

jest.mock('./health_status', () => ({
  ...jest.requireActual('./health_status'),
  loadHealthStatus: jest.fn(() => new Promise(() => {})),
}));

const createDataSetRow = ({
  name,
  dataSource,
}: {
  name: string;
  dataSource: string;
}): DataSetListRow =>
  ({
    name,
    data_source: dataSource,
    resource: 'bucket/*',
    description: '',
  }) as DataSetWithName;

const datasetsClient = { getFields: jest.fn() };

interface DiscoverLocatorMock {
  navigateSync: jest.Mock;
}

describe('DatasetsTable', () => {
  const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    const [first] = args;
    if (typeof first === 'string' && first.includes('Detected not recommended unit')) {
      return;
    }
  });

  afterAll(() => {
    consoleWarnSpy.mockRestore();
  });

  const renderTable = (
    props: Partial<React.ComponentProps<typeof DatasetsTable>> = {},
    discoverLocator?: DiscoverLocatorMock
  ) => {
    const history = createMemoryHistory({ initialEntries: ['/datasets'] });
    const view = render(
      <EuiProvider>
        <Router history={history}>
          <KibanaContextProvider
            services={{ docLinks: docLinksMock, discoverLocator, datasetsClient }}
          >
            <DatasetsTable
              items={[createDataSetRow({ name: 'set1', dataSource: 'ds1' })]}
              selectedItems={[]}
              dataSourceNames={['ds1']}
              onSelectionChange={jest.fn()}
              onSetState={jest.fn()}
              onDelete={jest.fn()}
              onDeleteSelected={jest.fn()}
              {...props}
            />
          </KibanaContextProvider>
        </Router>
      </EuiProvider>
    );
    return { ...view, history };
  };

  it('renders the loaded health status in the health column', async () => {
    jest.mocked(loadHealthStatus).mockResolvedValueOnce({ status: 'error' });
    const { getByRole, findByTestId } = renderTable();

    expect(getByRole('columnheader', { name: 'Health' })).toBeInTheDocument();
    expect(await findByTestId('dataFederationHealth-error')).toHaveTextContent('Error');
    expect(loadHealthStatus).toHaveBeenLastCalledWith(
      { name: 'set1', itemType: 'dataset', disabled: false },
      expect.any(AbortSignal),
      datasetsClient
    );
  });

  it('loads health as disabled for a dataset whose effective state is closed', async () => {
    renderTable({
      items: [
        {
          ...createDataSetRow({ name: 'off', dataSource: 'ds1' }),
          state: 'open',
          effective_state: 'closed',
        },
      ],
    });

    expect(loadHealthStatus).toHaveBeenLastCalledWith(
      { name: 'off', itemType: 'dataset', disabled: true },
      expect.any(AbortSignal),
      datasetsClient
    );
  });

  describe('WHEN toggling a dataset from the row actions menu', () => {
    it('SHOULD offer Close for an open dataset and request a close', async () => {
      const onSetState = jest.fn();
      const item = {
        ...createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
        state: 'open' as const,
      };
      const { getByTestId, queryByTestId } = renderTable({ items: [item], onSetState });

      fireEvent.click(getByTestId('dataSetsSetsActionsButton'));
      expect(queryByTestId('dataSetsSetsOpenButton')).not.toBeInTheDocument();
      fireEvent.click(getByTestId('dataSetsSetsCloseButton'));

      expect(onSetState).toHaveBeenCalledWith([item], 'close');
    });

    it('SHOULD offer Open for a closed dataset and request an open', async () => {
      const onSetState = jest.fn();
      const item = {
        ...createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
        state: 'closed' as const,
      };
      const { getByTestId, queryByTestId } = renderTable({ items: [item], onSetState });

      fireEvent.click(getByTestId('dataSetsSetsActionsButton'));
      expect(queryByTestId('dataSetsSetsCloseButton')).not.toBeInTheDocument();
      fireEvent.click(getByTestId('dataSetsSetsOpenButton'));

      expect(onSetState).toHaveBeenCalledWith([item], 'open');
    });
  });

  describe('WHEN datasets are selected', () => {
    const openItem = {
      ...createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
      state: 'open' as const,
    };
    const closedItem = {
      ...createDataSetRow({ name: 'set2', dataSource: 'ds1' }),
      state: 'closed' as const,
    };

    const openBulkActionsMenu = (props: Partial<React.ComponentProps<typeof DatasetsTable>>) => {
      const view = renderTable({ items: [openItem, closedItem], ...props });
      fireEvent.click(view.getByTestId('dataSetsSetsBulkActionsButton'));
      return view;
    };

    it('SHOULD let every dataset be selected, open or closed', async () => {
      const { getAllByRole } = renderTable({ items: [openItem, closedItem] });

      const rowCheckboxes = getAllByRole('checkbox').filter((checkbox) =>
        checkbox.getAttribute('data-test-subj')?.startsWith('checkboxSelectRow')
      );
      expect(rowCheckboxes).toHaveLength(2);
      rowCheckboxes.forEach((checkbox) => expect(checkbox).toBeEnabled());
    });

    it('SHOULD show a single manage button labeled with the selection count', async () => {
      const { getByTestId } = renderTable({
        items: [openItem, closedItem],
        selectedItems: [openItem, closedItem],
      });

      expect(getByTestId('dataSetsSetsBulkActionsButton')).toHaveTextContent('Manage 2 datasets');
    });

    it('SHOULD offer delete, close, and open for a mixed selection', async () => {
      const { getByTestId } = openBulkActionsMenu({ selectedItems: [openItem, closedItem] });

      expect(getByTestId('dataSetsSetsBulkCloseButton')).toHaveTextContent('Close datasets');
      expect(getByTestId('dataSetsSetsBulkOpenButton')).toHaveTextContent('Open datasets');
      expect(getByTestId('dataSetsSetsDeleteButton')).toHaveTextContent('Delete datasets');
    });

    it('SHOULD omit open when every selected dataset is open', async () => {
      const { getByTestId, queryByTestId } = openBulkActionsMenu({ selectedItems: [openItem] });

      expect(getByTestId('dataSetsSetsBulkCloseButton')).toHaveTextContent('Close dataset');
      expect(queryByTestId('dataSetsSetsBulkOpenButton')).not.toBeInTheDocument();
      expect(getByTestId('dataSetsSetsDeleteButton')).toBeInTheDocument();
    });

    it('SHOULD omit close when every selected dataset is closed', async () => {
      const { getByTestId, queryByTestId } = openBulkActionsMenu({ selectedItems: [closedItem] });

      expect(getByTestId('dataSetsSetsBulkOpenButton')).toBeInTheDocument();
      expect(queryByTestId('dataSetsSetsBulkCloseButton')).not.toBeInTheDocument();
      expect(getByTestId('dataSetsSetsDeleteButton')).toBeInTheDocument();
    });

    it('SHOULD open only the closed selected datasets', async () => {
      const onSetState = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedItems: [openItem, closedItem],
        onSetState,
      });

      fireEvent.click(getByTestId('dataSetsSetsBulkOpenButton'));
      expect(onSetState).toHaveBeenCalledWith([closedItem], 'open');
    });

    it('SHOULD close only the open selected datasets', async () => {
      const onSetState = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedItems: [openItem, closedItem],
        onSetState,
      });

      fireEvent.click(getByTestId('dataSetsSetsBulkCloseButton'));
      expect(onSetState).toHaveBeenCalledWith([openItem], 'close');
    });

    it('SHOULD request deleting every selected dataset', async () => {
      const onDeleteSelected = jest.fn();
      const { getByTestId } = openBulkActionsMenu({
        selectedItems: [openItem, closedItem],
        onDeleteSelected,
      });

      fireEvent.click(getByTestId('dataSetsSetsDeleteButton'));
      expect(onDeleteSelected).toHaveBeenCalledWith([openItem, closedItem]);
    });
  });

  it('links the add dataset button to the create wizard', async () => {
    const { getByTestId, history } = renderTable();

    fireEvent.click(getByTestId('dataSetsSetsCreateButton'));
    expect(history.location.pathname).toBe(CREATE_DATASET_PATH);
  });

  it('keeps the add dataset button enabled when there are no data sources', async () => {
    const { getByTestId, history } = renderTable({ items: [], dataSourceNames: [] });

    const createButton = getByTestId('dataSetsSetsCreateButton');
    expect(createButton).toBeEnabled();

    fireEvent.click(createButton);
    expect(history.location.pathname).toBe(CREATE_DATASET_PATH);
  });

  it('filters rows by the selected data sources', async () => {
    const { getByRole, findByRole, queryByText } = renderTable({
      items: [
        createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
        createDataSetRow({ name: 'set2', dataSource: 'ds10' }),
        createDataSetRow({ name: 'set3', dataSource: 'ds2' }),
      ],
      dataSourceNames: ['ds1', 'ds10', 'ds2'],
    });

    await act(async () => {
      fireEvent.click(getByRole('button', { name: /Data sources/ }));
    });
    const ds1Option = await findByRole('option', { name: 'ds1' });
    await act(async () => {
      fireEvent.click(ds1Option);
    });

    expect(queryByText('set1')).toBeInTheDocument();
    expect(queryByText('set2')).not.toBeInTheDocument();
    expect(queryByText('set3')).not.toBeInTheDocument();

    const ds2Option = await findByRole('option', { name: 'ds2' });
    await act(async () => {
      fireEvent.click(ds2Option);
    });

    expect(queryByText('set1')).toBeInTheDocument();
    expect(queryByText('set2')).not.toBeInTheDocument();
    expect(queryByText('set3')).toBeInTheDocument();
  });

  it('clears the selection when the data source filter changes', async () => {
    const onSelectionChange = jest.fn();
    const selectedItems = [createDataSetRow({ name: 'set1', dataSource: 'ds1' })];

    const { getByRole, findByRole } = renderTable({
      items: [...selectedItems, createDataSetRow({ name: 'set2', dataSource: 'ds2' })],
      selectedItems,
      dataSourceNames: ['ds1', 'ds2'],
      onSelectionChange,
    });

    await act(async () => {
      fireEvent.click(getByRole('button', { name: /Data sources/ }));
    });
    const option = await findByRole('option', { name: 'ds2' });
    await act(async () => {
      fireEvent.click(option);
    });

    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });

  const twoRows = [
    createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
    createDataSetRow({ name: 'set2', dataSource: 'ds1' }),
  ];

  it('navigates to the edit wizard from the row actions menu', async () => {
    const { getAllByTestId, getByTestId, history } = renderTable({ items: twoRows });

    fireEvent.click(getAllByTestId('dataSetsSetsActionsButton')[0]);
    fireEvent.click(getByTestId('dataSetsSetsEditButton'));
    expect(history.location.pathname).toBe(getEditDatasetPath('set1'));
  });

  it('calls onDelete from the row actions menu', async () => {
    const onDelete = jest.fn();
    const { getAllByTestId, getByTestId } = renderTable({ items: twoRows, onDelete });

    fireEvent.click(getAllByTestId('dataSetsSetsActionsButton')[1]);
    fireEvent.click(getByTestId('dataSetsSetsDeleteIconButton'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ name: 'set2' }));
  });

  it('opens Discover with an ES|QL query for the dataset', async () => {
    const navigateSync = jest.fn();
    const { getByTestId } = renderTable({}, { navigateSync });

    fireEvent.click(getByTestId('dataSetsSetsDiscoverButton'));
    expect(navigateSync).toHaveBeenCalledTimes(1);
    expect(navigateSync).toHaveBeenCalledWith({ query: { esql: 'FROM set1' } });
  });

  it('quotes dataset names that need quoting in ES|QL when opening Discover', async () => {
    const navigateSync = jest.fn();
    const { getByTestId } = renderTable(
      { items: [createDataSetRow({ name: 'set=[1]', dataSource: 'ds1' })] },
      { navigateSync }
    );

    fireEvent.click(getByTestId('dataSetsSetsDiscoverButton'));
    expect(navigateSync).toHaveBeenCalledWith({ query: { esql: 'FROM "set=[1]"' } });
  });

  it('disables the row actions while rows are selected', async () => {
    const navigateSync = jest.fn();
    const selectedItems = [createDataSetRow({ name: 'set1', dataSource: 'ds1' })];
    const { getByTestId } = renderTable({ items: selectedItems, selectedItems }, { navigateSync });

    expect(getByTestId('dataSetsSetsActionsButton')).toHaveAttribute('aria-disabled', 'true');
    const discoverButton = getByTestId('dataSetsSetsDiscoverButton');
    expect(discoverButton).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(discoverButton);
    expect(navigateSync).not.toHaveBeenCalled();
  });

  it('hides the Discover link when Discover is unavailable', async () => {
    const { queryByTestId } = renderTable();

    expect(queryByTestId('dataSetsSetsDiscoverButton')).not.toBeInTheDocument();
  });

  it('shows the manage button only when selection is non-empty', async () => {
    const selectedItems = [createDataSetRow({ name: 'set1', dataSource: 'ds1' })];
    const items = [...selectedItems, createDataSetRow({ name: 'set2', dataSource: 'ds1' })];

    const { queryByTestId, unmount } = renderTable({ items });
    expect(queryByTestId('dataSetsSetsBulkActionsButton')).not.toBeInTheDocument();
    unmount();

    const { getByTestId } = renderTable({ items, selectedItems });
    expect(getByTestId('dataSetsSetsBulkActionsButton')).toHaveTextContent('Manage dataset');
  });
});
