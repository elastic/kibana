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
import { CREATE_DATASET_PATH, getCloneDatasetPath, getEditDatasetPath } from './app_paths';
import type { DataSetListRow } from './datasets_table';
import { DatasetsTable } from './datasets_table';
import { docLinksMock } from './doc_links_mock';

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
          <KibanaContextProvider services={{ docLinks: docLinksMock, discoverLocator }}>
            <DatasetsTable
              items={[createDataSetRow({ name: 'set1', dataSource: 'ds1' })]}
              selectedItems={[]}
              dataSourceNames={['ds1']}
              onSelectionChange={jest.fn()}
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

  it('shows every dataset when no initial data source is given', async () => {
    const { queryByText } = renderTable({
      items: [
        createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
        createDataSetRow({ name: 'set2', dataSource: 'ds2' }),
      ],
      dataSourceNames: ['ds1', 'ds2'],
    });

    expect(queryByText('set1')).toBeInTheDocument();
    expect(queryByText('set2')).toBeInTheDocument();
  });

  describe('with an initial data source', () => {
    const initialFilterProps = {
      items: [
        createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
        createDataSetRow({ name: 'set2', dataSource: 'ds10' }),
        createDataSetRow({ name: 'set3', dataSource: 'ds2' }),
      ],
      dataSourceNames: ['ds1', 'ds10', 'ds2'],
      initialDataSource: 'ds1',
    };

    it('only shows datasets of that data source', async () => {
      const { queryByText, getByTestId } = renderTable(initialFilterProps);

      expect(queryByText('set1')).toBeInTheDocument();
      expect(queryByText('set2')).not.toBeInTheDocument();
      expect(queryByText('set3')).not.toBeInTheDocument();
      expect(getByTestId('dataSetsSetsSearch')).toHaveValue('data_source=(ds1)');
    });

    it('marks the data source as selected in the filter', async () => {
      const { getByRole, findByRole } = renderTable(initialFilterProps);

      await act(async () => {
        fireEvent.click(getByRole('button', { name: /Data sources/ }));
      });
      expect(await findByRole('option', { name: 'ds1' })).toHaveAttribute('aria-checked', 'true');
      expect(await findByRole('option', { name: 'ds2' })).toHaveAttribute('aria-checked', 'false');
    });

    it('lets the user change the filter', async () => {
      const { getByRole, findByRole, queryByText } = renderTable(initialFilterProps);

      await act(async () => {
        fireEvent.click(getByRole('button', { name: /Data sources/ }));
      });
      const option = await findByRole('option', { name: 'ds2' });
      await act(async () => {
        fireEvent.click(option);
      });

      expect(queryByText('set1')).toBeInTheDocument();
      expect(queryByText('set2')).not.toBeInTheDocument();
      expect(queryByText('set3')).toBeInTheDocument();
    });

    it('lets the user clear the filter', async () => {
      const { getByRole, findByRole, queryByText } = renderTable(initialFilterProps);

      await act(async () => {
        fireEvent.click(getByRole('button', { name: /Data sources/ }));
      });
      const option = await findByRole('option', { name: 'ds1' });
      await act(async () => {
        fireEvent.click(option);
      });

      expect(queryByText('set1')).toBeInTheDocument();
      expect(queryByText('set2')).toBeInTheDocument();
      expect(queryByText('set3')).toBeInTheDocument();
    });

    it('clears the selection when the user changes the filter', async () => {
      const onSelectionChange = jest.fn();
      const { getByRole, findByRole } = renderTable({ ...initialFilterProps, onSelectionChange });

      expect(onSelectionChange).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(getByRole('button', { name: /Data sources/ }));
      });
      const option = await findByRole('option', { name: 'ds2' });
      await act(async () => {
        fireEvent.click(option);
      });

      expect(onSelectionChange).toHaveBeenCalledWith([]);
    });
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

  describe('state filter', () => {
    const stateRows = [
      createDataSetRow({ name: 'set1', dataSource: 'ds1' }),
      createDataSetRow({ name: 'set2', dataSource: 'ds2' }),
      createDataSetRow({ name: 'set3', dataSource: 'ds1' }),
    ];
    const stateProps = {
      items: stateRows,
      dataSourceNames: ['ds1', 'ds2'],
      disabledDataSourceNames: new Set(['ds2']),
    };

    // The column header is also a "State" button, so pick the one that opens the filter popover.
    const openStateFilter = async (view: ReturnType<typeof renderTable>) => {
      const button = view
        .getAllByRole('button', { name: /State/ })
        .find((candidate) => !candidate.closest('th'));
      await act(async () => {
        fireEvent.click(button as HTMLElement);
      });
    };
    const chooseState = async (view: ReturnType<typeof renderTable>, name: 'Open' | 'Closed') => {
      await openStateFilter(view);
      const option = await view.findByRole('option', { name });
      await act(async () => {
        fireEvent.click(option);
      });
    };

    it('offers the Open and Closed states', async () => {
      const view = renderTable(stateProps);

      await openStateFilter(view);
      expect(await view.findByRole('option', { name: 'Open' })).toBeInTheDocument();
      expect(await view.findByRole('option', { name: 'Closed' })).toBeInTheDocument();
    });

    it('only shows open datasets, treating those of a closed data source as closed', async () => {
      const view = renderTable(stateProps);

      await chooseState(view, 'Open');

      expect(view.queryByText('set1')).toBeInTheDocument();
      expect(view.queryByText('set2')).not.toBeInTheDocument();
      expect(view.queryByText('set3')).toBeInTheDocument();
    });

    it('only shows closed datasets', async () => {
      const view = renderTable(stateProps);

      await chooseState(view, 'Closed');

      expect(view.queryByText('set1')).not.toBeInTheDocument();
      expect(view.queryByText('set2')).toBeInTheDocument();
      expect(view.queryByText('set3')).not.toBeInTheDocument();
    });

    it('reacts when a dataset is closed from the row actions', async () => {
      const view = renderTable({ ...stateProps, disabledDataSourceNames: new Set() });

      await chooseState(view, 'Open');
      expect(view.queryByText('set1')).toBeInTheDocument();

      fireEvent.click(view.getAllByTestId('dataSetsSetsActionsButton')[0]);
      await act(async () => {
        fireEvent.click(view.getByTestId('dataSetsSetsToggleOpenButton'));
      });

      expect(view.queryByText('set1')).not.toBeInTheDocument();
      expect(view.queryByText('set2')).toBeInTheDocument();
    });

    it('reacts when the data source is closed or opened', async () => {
      const view = renderTable({ ...stateProps, disabledDataSourceNames: new Set() });
      const renderWith = (disabledDataSourceNames: ReadonlySet<string>) =>
        view.rerender(
          <EuiProvider>
            <Router history={view.history}>
              <KibanaContextProvider services={{ docLinks: docLinksMock }}>
                <DatasetsTable
                  {...stateProps}
                  selectedItems={[]}
                  onSelectionChange={jest.fn()}
                  onDelete={jest.fn()}
                  onDeleteSelected={jest.fn()}
                  disabledDataSourceNames={disabledDataSourceNames}
                />
              </KibanaContextProvider>
            </Router>
          </EuiProvider>
        );

      await chooseState(view, 'Closed');
      expect(view.queryByText('set2')).not.toBeInTheDocument();

      renderWith(new Set(['ds2']));
      expect(view.queryByText('set2')).toBeInTheDocument();
      expect(view.queryByText('set1')).not.toBeInTheDocument();

      renderWith(new Set());
      expect(view.queryByText('set2')).not.toBeInTheDocument();
    });

    it('clears the selection when the state filter changes', async () => {
      const onSelectionChange = jest.fn();
      const view = renderTable({ ...stateProps, onSelectionChange });

      await chooseState(view, 'Open');

      expect(onSelectionChange).toHaveBeenCalledWith([]);
    });

    it('clears the selection after bulk closing while filtered to open datasets', async () => {
      const onSelectionChange = jest.fn();
      const selectedItems = [stateRows[0]];
      const view = renderTable({ ...stateProps, selectedItems, onSelectionChange });

      await chooseState(view, 'Open');
      onSelectionChange.mockClear();

      fireEvent.click(view.getByTestId('dataSetsSetsManageButton'));
      await act(async () => {
        fireEvent.click(view.getByTestId('dataSetsSetsManageButtonClose'));
      });

      expect(onSelectionChange).toHaveBeenCalledWith([]);
    });

    it('combines with the initial data source filter', async () => {
      const view = renderTable({ ...stateProps, initialDataSource: 'ds1' });

      expect(view.getByTestId('dataSetsSetsSearch')).toHaveValue('data_source=(ds1)');
      expect(view.queryByText('set1')).toBeInTheDocument();
      expect(view.queryByText('set2')).not.toBeInTheDocument();

      await chooseState(view, 'Open');

      expect(view.getByTestId('dataSetsSetsSearch')).toHaveValue('data_source=(ds1) state=open');
      expect(view.queryByText('set1')).toBeInTheDocument();
      expect(view.queryByText('set3')).toBeInTheDocument();
      expect(view.queryByText('set2')).not.toBeInTheDocument();

      await chooseState(view, 'Closed');
      expect(view.queryByText('set1')).not.toBeInTheDocument();
      expect(view.queryByText('set3')).not.toBeInTheDocument();
    });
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

  it('navigates to the clone wizard from the row actions menu', async () => {
    const { getAllByTestId, getByTestId, history } = renderTable({ items: twoRows });

    fireEvent.click(getAllByTestId('dataSetsSetsActionsButton')[1]);
    fireEvent.click(getByTestId('dataSetsSetsCloneButton'));
    expect(history.location.pathname).toBe(getCloneDatasetPath('set2'));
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

  it('shows bulk delete when selection is non-empty and calls onDeleteSelected', async () => {
    const onDeleteSelected = jest.fn();
    const selectedItems = [createDataSetRow({ name: 'set1', dataSource: 'ds1' })];
    const { getByTestId } = renderTable({
      items: [...selectedItems, createDataSetRow({ name: 'set2', dataSource: 'ds1' })],
      selectedItems,
      onDeleteSelected,
    });

    fireEvent.click(getByTestId('dataSetsSetsManageButton'));
    fireEvent.click(getByTestId('dataSetsSetsManageButtonDelete'));
    expect(onDeleteSelected).toHaveBeenCalledTimes(1);
    expect(onDeleteSelected).toHaveBeenCalledWith(selectedItems);
  });
});
