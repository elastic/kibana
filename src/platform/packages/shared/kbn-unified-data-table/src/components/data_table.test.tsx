/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import '@kbn/code-editor-mock/jest_helper';
import type { DataTableRecord, EsHitRecord } from '@kbn/discover-utils/types';
import type {
  EuiDataGridCellValueElementProps,
  EuiDataGridCustomBodyProps,
  EuiDataGridProps,
} from '@elastic/eui';
import type { EuiDataGridRefProps } from '@elastic/eui';
import type { RestorableStateProviderApi } from '@kbn/restorable-state';
import type { Storage } from '@kbn/kibana-utils-browser';
import type { UnifiedDataTableProps } from './data_table';
import React, { useCallback, useState } from 'react';
import userEvent, { PointerEventsCheckLevel } from '@testing-library/user-event';
import { buildDataTableRecord, getDocId } from '@kbn/discover-utils';
import { EsqlSource } from '@kbn/data-source';
import {
  buildDataViewMock,
  deepMockedFields,
  esHitsMock,
  generateEsHits,
} from '@kbn/discover-utils/src/__mocks__';
import {
  BUTTON_NEXT_TEST_SUBJ,
  BUTTON_PREV_TEST_SUBJ,
  BUTTON_TEST_SUBJ,
  COUNTER_TEST_SUBJ,
  HIGHLIGHT_CLASS_NAME,
  INPUT_TEST_SUBJ,
} from '@kbn/data-grid-in-table-search';
import { capabilitiesServiceMock } from '@kbn/core-capabilities-browser-mocks';
import { CELL_CLASS } from '../utils/get_render_cell_value';
import { DataLoadingState, UnifiedDataTable } from './data_table';
import { ColumnControlWithSummary } from './column_control_with_summary';
import { renderCustomToolbar } from './custom_toolbar/render_custom_toolbar';
import { dataViewsMock } from '../../__mocks__/data_views';
import { DataGridDensity, defaultTimeColumnWidth } from '../constants';
import type { CustomCellRenderer } from '../types';
import { copyToClipboard, EuiButton, EuiThemeProvider } from '@elastic/eui';
import { createAction, type Action } from '@kbn/ui-actions-plugin/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import {
  mockRowAdditionalLeadingControls,
  testTrailingControlColumns,
} from '../../__mocks__/external_control_columns';
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';
import { StaticLookupFormat } from '@kbn/field-formats-plugin/common';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { servicesMock } from '../../__mocks__/services';
import { useColumns } from '../hooks/use_data_grid_columns';
import { UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS } from '../hooks/use_full_screen_watcher';
import { waitForEuiPopoverClose, waitForEuiPopoverOpen } from '@elastic/eui/es/test/rtl';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';

const mockUseDataGridColumnsCellActions = jest.fn((_prop: unknown) => []);

jest.mock('@kbn/cell-actions', () => ({
  ...jest.requireActual('@kbn/cell-actions'),
  useDataGridColumnsCellActions: (prop: unknown) => mockUseDataGridColumnsCellActions(prop),
}));

const mockEuiDataGrid = jest.fn();

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  const ReactActual = jest.requireActual('react');

  return {
    ...actual,
    copyToClipboard: jest.fn(() => true),
    EuiDataGrid: ReactActual.forwardRef((props: EuiDataGridProps, ref: React.Ref<unknown>) => {
      mockEuiDataGrid(props);
      return <actual.EuiDataGrid {...props} ref={ref} />;
    }),
  };
});

const EXTENDED_JEST_TIMEOUT = 10000;

const capabilities = capabilitiesServiceMock.createStartContract().capabilities;

const dataViewMock = buildDataViewMock({
  fields: deepMockedFields,
  name: 'the-data-view',
  timeFieldName: '@timestamp',
});

const getProps = (): UnifiedDataTableProps => {
  const services = servicesMock;
  services.dataViewFieldEditor.userPermissions.editIndexPattern = jest.fn().mockReturnValue(true);

  return {
    ariaLabelledBy: '',
    cellActionsMetadata: {
      someKey: 'someValue',
    },
    columns: [],
    dataView: dataViewMock,
    expandedDoc: undefined,
    loadingState: DataLoadingState.loaded,
    onFilter: jest.fn(),
    onResize: jest.fn(),
    onSetColumns: jest.fn(),
    onSort: jest.fn(),
    rows: esHitsMock.map((hit) => buildDataTableRecord(hit, dataViewMock)),
    sampleSizeState: 30,
    searchDescription: '',
    searchTitle: '',
    services: {
      fieldFormats: services.fieldFormats,
      uiSettings: services.uiSettings,
      dataViewFieldEditor: services.dataViewFieldEditor,
      toastNotifications: services.toastNotifications,
      storage: services.storage as unknown as Storage,
      data: services.data,
      theme: services.theme,
      uiActions: services.uiActions,
    },
    setExpandedDoc: jest.fn(),
    settings: {},
    showTimeCol: true,
    sort: [],
  };
};

const DataTable = (props: Partial<UnifiedDataTableProps>) => (
  <KibanaContextProvider services={servicesMock}>
    <UnifiedDataTable {...getProps()} {...props} />
  </KibanaContextProvider>
);

const DataTableWithI18n = (props: UnifiedDataTableProps) => (
  <IntlProvider locale="en">
    <DataTable {...props} />
  </IntlProvider>
);

const clickSelectedDocumentsMenuAction = async (testSubj: string) => {
  await userEvent.click(screen.getByTestId(testSubj), {
    pointerEventsCheck: PointerEventsCheckLevel.Never,
  });
  await waitForEuiPopoverClose();
};

const getDisplayedDocNr = () => {
  const gridSelectionBtn = screen.queryByTestId('discoverDocTable');

  if (!gridSelectionBtn) return 0;

  const selectedNr = gridSelectionBtn.getAttribute('data-document-number');

  return Number(selectedNr);
};

const getLastEuiDataGridProps = () => mockEuiDataGrid.mock.calls.at(-1)?.[0] as EuiDataGridProps;

const getSelectedDocNr = () => {
  const gridSelectionBtn = screen.queryByTestId('unifiedDataTableSelectionBtn');

  if (!gridSelectionBtn) return 0;

  const selectedNr = gridSelectionBtn.getAttribute('data-selected-documents');

  return Number(selectedNr);
};

const openSelectedDocumentsMenu = async () => {
  await userEvent.click(screen.getByTestId('unifiedDataTableSelectionBtn'));
  await waitForEuiPopoverOpen();
};

const renderComponent = async (props: UnifiedDataTableProps = getProps()) => {
  const renderResult = render(<DataTableWithI18n {...props} />);
  await waitForDataGridRender();
  return renderResult;
};

const renderDataTable = async (props: Partial<UnifiedDataTableProps>) => {
  const DataTableWrapped = () => {
    const [columns, setColumns] = useState(props.columns ?? []);
    const [settings, setSettings] = useState(props.settings);
    const [sort, setSort] = useState(props.sort ?? []);

    const { onSetColumns } = useColumns({
      capabilities,
      columns,
      dataView: dataViewMock,
      dataViews: dataViewsMock,
      setAppState: useCallback((state) => {
        if (state.columns) setColumns(state.columns);
        if (state.settings) setSettings(state.settings);
      }, []),
      settings,
    });

    return (
      <EuiThemeProvider>
        <IntlProvider locale="en">
          <DataTable
            {...props}
            columns={columns}
            onResize={({ columnId, width }) => {
              setSettings({
                ...settings,
                columns: {
                  ...settings?.columns,
                  [columnId]: {
                    width,
                  },
                },
              });
            }}
            onSetColumns={onSetColumns}
            onSort={setSort as UnifiedDataTableProps['onSort']}
            settings={settings}
            sort={sort}
          />
        </IntlProvider>
      </EuiThemeProvider>
    );
  };

  const renderResult = render(<DataTableWrapped />);
  await waitForDataGridRender();

  return renderResult;
};

const toggleDocSelection = async (document: EsHitRecord) => {
  await userEvent.click(screen.getByTestId(`dscGridSelectDoc-${getDocId(document)}`));
};

const waitForDataGridRender = async () => {
  await screen.findByTestId('discoverDocTable');
};

describe('UnifiedDataTable', () => {
  const originalClipboard = global.window.navigator.clipboard;

  beforeAll(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: jest.fn(),
      },
      writable: true,
    });
  });

  afterAll(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('renderer selection', () => {
    let restoreLayout: () => void;

    beforeEach(() => {
      restoreLayout = mockDataGridLayout();
    });

    afterEach(() => restoreLayout());

    const rows: DataTableRecord[] = [
      { id: 'bergen', raw: {}, flattened: { name: 'Bergen', bytes: 12640 } },
      { id: 'oslo', raw: {}, flattened: { name: 'Oslo', bytes: 2840 } },
      { id: 'tromso', raw: {}, flattened: { name: 'Tromso', bytes: 73000 } },
    ];

    const getRendererProps = (): UnifiedDataTableProps => {
      const dataView = buildDataViewMock({ fields: deepMockedFields });
      const defaultFormatter = dataView.getFormatterForField;
      const cityFormatter = new StaticLookupFormat({
        lookupEntries: [{ key: 'Tromso', value: 'Tromsø' }],
      });
      dataView.getFormatterForField = (field) =>
        field?.name === 'name' ? cityFormatter : defaultFormatter(field);
      return {
        ...getProps(),
        dataView,
        rows,
        columns: ['name', 'bytes'],
        showTimeCol: false,
        renderDocumentView: 'external',
        dataSource: createMockEsqlSource([
          { name: 'name', type: 'string', esType: 'keyword', source: 'index' },
          { name: 'bytes', type: 'number', esType: 'long', source: 'index' },
        ]),
      };
    };

    it.each([
      ['omitted', {}, 'docTable'],
      ['false', { useDiscoverDataGrid: false }, 'docTable'],
      ['true', { useDiscoverDataGrid: true }, 'unifiedDataTableDiscoverGrid'],
    ] as const)(
      'reports loading, empty and refreshed results with the prop %s',
      async (_, override, gridId) => {
        const props = { ...getRendererProps(), ...override };
        const { rerender } = render(
          <DataTableWithI18n {...props} rows={[]} loadingState={DataLoadingState.loading} />
        );
        expect(screen.getByText('Loading results')).toBeVisible();
        expect(screen.queryByTestId('discoverDocTable')).not.toBeInTheDocument();

        rerender(<DataTableWithI18n {...props} rows={[]} />);
        const empty = screen.getByText('No results found').closest('[data-table-loaded]');
        expect(empty).toHaveAttribute('data-table-loaded', 'true');
        expect(empty).toHaveAttribute('data-document-number', '0');

        rerender(<DataTableWithI18n {...props} loadingState={DataLoadingState.loadingMore} />);
        expect(await screen.findByTestId(gridId)).toBeVisible();
        expect(screen.getByTestId('discoverDocTable')).toHaveAttribute(
          'data-table-loaded',
          'false'
        );
        expect(getDisplayedDocNr()).toBe(3);

        rerender(<DataTableWithI18n {...props} />);
        expect(screen.getByTestId('discoverDocTable')).toHaveAttribute('data-table-loaded', 'true');
        expect(await screen.findByText('Tromsø')).toBeVisible();
      }
    );

    const enterCell = async (name: string) => {
      const cell = await screen.findByRole('gridcell', { name });
      await userEvent.click(cell);
      await userEvent.keyboard('{Enter}');
      return within(cell);
    };

    it('filters using the raw value and copies the formatted value after sorting and paging', async () => {
      const props = getRendererProps();
      render(
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          rowsPerPageState={1}
          rowsPerPageOptions={[1, 3]}
          sort={[['bytes', 'asc']]}
        />
      );
      expect(await screen.findByRole('gridcell', { name: 'Oslo' })).toBeVisible();
      await userEvent.click(screen.getByTestId('pagination-button-2'));
      const cell = await enterCell('Tromsø');
      const include = cell.getByRole('button', { name: 'Filter for' });
      expect(include).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await userEvent.click(cell.getByRole('button', { name: 'Filter out' }));
      expect(props.onFilter).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ name: 'name' }),
        'Tromso',
        '+'
      );
      expect(props.onFilter).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ name: 'name' }),
        'Tromso',
        '-'
      );
      await userEvent.keyboard('{Enter}');
      await userEvent.click(cell.getByRole('button', { name: 'Copy value' }));
      expect(copyToClipboard).toHaveBeenCalledWith('Tromsø');
      expect(props.services.toastNotifications.addInfo).toHaveBeenCalledWith({
        title: 'Copied to clipboard',
      });
    });

    it('passes the displayed record and position to custom cells while preserving copy and filters', async () => {
      const props = getRendererProps();
      const rendered = jest.fn();
      const renderers: CustomCellRenderer = {
        name: function City(cell) {
          const { setCellProps, row } = cell;
          React.useEffect(() => {
            setCellProps({
              className: 'city',
              'data-test-subj': 'cityCell',
              style: { fontWeight: 'bold' },
            });
          }, [setCellProps]);
          rendered(cell);
          return <span>Location {row.id}</span>;
        },
      };
      const table = (externalCustomRenderers?: CustomCellRenderer) => (
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          columns={['bytes', 'name']}
          sort={[['bytes', 'asc']]}
          rowsPerPageState={1}
          rowsPerPageOptions={[1, 3]}
          dataGridDensityState={DataGridDensity.NORMAL}
          externalCustomRenderers={externalCustomRenderers}
          copyValueConverters={{ name: ({ row }) => `City ${row.id}` }}
        />
      );
      const { rerender } = render(table(renderers));
      expect(await screen.findByText('Location oslo')).toBeVisible();
      await userEvent.click(screen.getByTestId('pagination-button-2'));
      const cell = await screen.findByRole('gridcell', { name: 'Location tromso' });
      expect(rendered).toHaveBeenLastCalledWith(
        expect.objectContaining({
          row: rows[2],
          rowIndex: 2,
          columnId: 'name',
          colIndex: 3,
          dataView: props.dataView,
          dataSource: props.dataSource,
          fieldFormats: props.services.fieldFormats,
          isCompressed: false,
          isDetails: false,
          isExpanded: false,
          isExpandable: true,
        })
      );
      expect(within(cell).getByTestId('cityCell')).toHaveClass('city');
      expect(within(cell).getByTestId('cityCell')).toHaveStyle({
        fontWeight: 'bold',
        height: '100%',
      });
      const setData = jest.fn();
      await userEvent.click(cell);
      fireEvent.copy(cell, { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith('text/plain', 'City tromso');
      await userEvent.click(within(cell).getByRole('button', { name: 'Filter for' }));
      expect(props.onFilter).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'name' }),
        'Tromso',
        '+'
      );

      rerender(table({ name: ({ row }) => <span>New profile {row.id}</span> }));
      expect(await screen.findByText('New profile tromso')).toBeVisible();
      expect(screen.queryByTestId('cityCell')).not.toBeInTheDocument();

      rerender(table());
      expect(await screen.findByRole('gridcell', { name: 'Tromsø' })).toBeVisible();
    });

    it('renders only the selected top-level object fields in the cell and its details', async () => {
      const row = buildDataTableRecord(
        { _id: '1', _index: 'test', fields: { 'object.value': [100], 'other.value': [42] } },
        dataViewMock
      );
      render(
        <DataTableWithI18n
          {...getProps()}
          useDiscoverDataGrid
          showTimeCol={false}
          rows={[row]}
          columns={['object']}
          visibleCellActions={3}
        />
      );

      const cell = await screen.findByRole('gridcell', { name: /object\.value/ });
      expect(cell).toHaveTextContent('100');
      expect(cell).not.toHaveTextContent('other.value');
      await userEvent.click(cell);
      await userEvent.keyboard('{Enter}');
      const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
      expect(
        details.getByLabelText('Read only JSON view of an elasticsearch document')
      ).toHaveValue(JSON.stringify({ 'object.value': [100] }, null, 2));
    });

    it('disables expansion and actions on a configured Summary for change-point results', async () => {
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          columns={['_source']}
          visibleCellActions={3}
          externalCustomRenderers={{
            _source: ({ row, isExpandable }) => (
              <span>
                {row.id} {String(isExpandable)}
              </span>
            ),
          }}
          customGridColumnsConfiguration={{
            _source: ({ column }) => ({ ...column, isExpandable: false, cellActions: [] }),
          }}
        />
      );

      const cell = await screen.findByRole('gridcell', { name: /bergen/ });
      await userEvent.click(cell);
      expect(within(cell).queryAllByRole('button')).toHaveLength(0);
      expect(cell).toHaveTextContent('bergen false');
      await userEvent.keyboard('{Enter}');
      expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
    });

    it('pretty-prints embedded JSON only in expanded string cells', async () => {
      const message = 'items: [1,2,3]';
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          columns={['message']}
          dataSource={createMockEsqlSource([
            { name: 'message', type: 'string', esType: 'text', source: 'index' },
          ])}
          rows={[{ id: 'one', raw: {}, flattened: { message } }]}
          visibleCellActions={3}
        />
      );

      await enterCell(message);
      const details = await screen.findByRole('dialog', { name: 'Cell details' });
      expect(details.textContent).toContain('items:\n[\n  1,\n  2,\n  3\n]');
    });

    it.each([
      ['Filter for', '+'],
      ['Filter out', '-'],
    ])('closes details and restores focus after filtering with %s', async (label, mode) => {
      const onFilter = jest.fn();
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          visibleCellActions={1}
          onFilter={onFilter}
        />
      );

      const cell = await screen.findByRole('gridcell', { name: 'Tromsø' });
      await userEvent.click(cell);
      await userEvent.keyboard('{Enter}');
      const details = await screen.findByRole('dialog', { name: 'Cell details' });
      await userEvent.click(within(details).getByRole('button', { name: label }));
      expect(onFilter).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'name' }),
        'Tromso',
        mode
      );
      expect(details).not.toBeInTheDocument();
      await waitFor(() => expect(cell).toHaveFocus());
    });

    it('renders the default Summary as formatted fields and keeps copy and details independent', async () => {
      const row = { ...rows[2], raw: rows[2].flattened };
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          rows={[row]}
          columns={['_source']}
          maxDocFieldsDisplayed={1}
          visibleCellActions={3}
          copyValueConverters={{ _source: () => 'Copied document' }}
        />
      );

      const summary = await screen.findByTestId('discoverCellDescriptionList');
      expect(within(summary).getByText('name')).toBeVisible();
      expect(within(summary).getByText('Tromsø')).toBeVisible();
      expect(summary).not.toHaveTextContent('bytes');

      const cell = screen.getByRole('gridcell', { name: /Tromsø/ });
      await userEvent.click(cell);
      const setData = jest.fn();
      fireEvent.copy(cell, { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith('text/plain', 'Copied document');

      await userEvent.keyboard('{Enter}');
      const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
      expect(
        details.getByLabelText('Read only JSON view of an elasticsearch document')
      ).toHaveValue(JSON.stringify(row.raw, null, 2));
    });

    it('renders custom Summary details and lets the renderer close them and restore focus', async () => {
      const props = getRendererProps();
      render(
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          columns={['_source']}
          visibleCellActions={3}
          externalCustomRenderers={{
            _source: ({ row, isDetails, isExpandable, isExpanded, closePopover }) =>
              isDetails ? (
                <button onClick={closePopover}>Filter {row.id}</button>
              ) : (
                <span>{[row.id, isExpandable, isExpanded].join(' ')}</span>
              ),
          }}
        />
      );

      const cell = await screen.findByRole('gridcell', { name: 'bergen true false' });
      await userEvent.click(cell);
      await userEvent.keyboard('{Enter}');
      const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
      expect(cell).toHaveAccessibleName('bergen true true');
      expect(screen.getByRole('gridcell', { name: 'oslo true false' })).toBeVisible();
      expect(details.getAllByRole('button', { name: /^Close/ })).toHaveLength(1);
      await userEvent.click(details.getByRole('button', { name: 'Filter bergen' }));
      expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
      await waitFor(() => expect(cell).toHaveFocus());
      expect(cell).toHaveAccessibleName('bergen true false');
    });

    it('renders selected fields in the JSON tree instead of a custom Summary and copies JSON', async () => {
      const renderSummary = jest.fn(() => <span>Custom summary</span>);
      const configureSummary = jest.fn(() => ({ id: '_source', display: 'Custom summary' }));
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          rows={[rows[0]]}
          columns={['name']}
          documentsDisplayModeState="json"
          externalCustomRenderers={{ _source: renderSummary }}
          customGridColumnsConfiguration={{ _source: configureSummary }}
        />
      );

      const cell = await screen.findByRole('gridcell', { name: /JSON tree view/ });
      const tree = within(cell).getByRole('tree');
      expect(tree).toHaveTextContent('Bergen');
      expect(tree).not.toHaveTextContent('bytes');
      expect(renderSummary).not.toHaveBeenCalled();
      expect(configureSummary).not.toHaveBeenCalled();

      await userEvent.click(cell);
      const setData = jest.fn();
      fireEvent.copy(cell, { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith(
        'text/plain',
        JSON.stringify({ name: 'Bergen' }, null, 2)
      );
    });

    it('applies JSON settings and lets users expand and filter array values', async () => {
      const props = getRendererProps();
      render(
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          rows={[{ id: 'one', raw: {}, flattened: { name: null, bytes: [100, 200] } }]}
          columns={[]}
          documentsDisplayModeState="json"
          jsonModeSettingsState={{ hideNulls: true, defaultRenderedNodes: 0 }}
        />
      );

      const tree = await screen.findByRole('tree');
      expect(tree).not.toHaveTextContent('name');
      const bytes = within(tree).getByRole('treeitem', { expanded: false });
      await userEvent.click(bytes);
      expect(bytes).toHaveAttribute('aria-expanded', 'true');
      await userEvent.hover(within(tree).getByRole('treeitem', { name: /200/ }));
      await userEvent.click(within(tree).getByTestId('jsonTreeViewerFilterFor-bytes.1'));
      expect(props.onFilter).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'bytes' }),
        [200],
        '+'
      );
    });

    it('limits inline actions and keeps all actions available in cell details', async () => {
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          visibleCellActions={1}
          copyValueConverters={{ name: ({ row }) => `City ${row.id}` }}
        />
      );

      const cell = await enterCell('Tromsø');
      expect(cell.getByRole('button', { name: 'Filter for' })).toBeVisible();
      expect(cell.queryByRole('button', { name: 'Filter out' })).not.toBeInTheDocument();
      expect(cell.queryByRole('button', { name: 'Copy value' })).not.toBeInTheDocument();

      const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
      expect(details.getByText('Tromsø')).toBeVisible();
      expect(details.getByRole('button', { name: 'Filter for' })).toHaveTextContent(/^Filter for$/);
      expect(details.getByRole('button', { name: 'Filter out' })).toHaveTextContent(/^Filter out$/);
      const copy = details.getByRole('button', { name: 'Copy value' });
      expect(copy).toHaveTextContent(/^Copy value$/);
      await userEvent.click(copy);
      expect(copyToClipboard).toHaveBeenCalledWith('City tromso');
      expect(details.getByText('Tromsø')).toBeVisible();
    });

    it('keeps copy available for ignored values while hiding both filters', async () => {
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          rows={[{ ...rows[0], raw: { _ignored: ['name'] } }, rows[1]]}
        />
      );
      const cell = await enterCell('Bergen');
      expect(cell.getByRole('button', { name: 'Copy value' })).toBeVisible();
      expect(cell.queryByRole('button', { name: /Filter/ })).not.toBeInTheDocument();
      const indexed = await enterCell('Oslo');
      expect(indexed.getByRole('button', { name: 'Filter for' })).toBeVisible();
    });

    it('uses the original message and query for Find similar values on a text field and its Summary', async () => {
      const props = getRendererProps();
      const executeTriggerActions = jest.fn();
      const uiActions = { ...servicesMock.uiActions, hasAction: () => true, executeTriggerActions };
      const query = { esql: 'FROM logs-*' };
      const onOpenInNewTab = jest.fn();
      const table = (column: string) => (
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          dataView={dataViewMock}
          dataSource={createMockEsqlSource([
            { name: 'message', type: 'string', esType: 'text', source: 'index' },
          ])}
          columns={[column]}
          rows={[{ id: 'log', raw: {}, flattened: { message: 'connection ended' } }]}
          copyValueConverters={{ _source: () => 'Summary text', message: () => 'Copied text' }}
          services={{ ...props.services, uiActions }}
          queryContext={{ query }}
          onOpenInNewTab={onOpenInNewTab}
        />
      );
      const { rerender } = render(table('message'));
      const message = await enterCell('connection ended');
      await userEvent.click(message.getByRole('button', { name: 'Find similar values' }));
      rerender(table('_source'));
      const summary = await enterCell('message connection ended');
      expect(summary.getByRole('button', { name: 'Copy value' })).toBeVisible();
      expect(summary.queryByRole('button', { name: /Filter/ })).not.toBeInTheDocument();
      await userEvent.click(summary.getByRole('button', { name: 'Find similar values' }));
      for (const call of [1, 2]) {
        expect(executeTriggerActions).toHaveBeenNthCalledWith(
          call,
          'REVERSE_CATEGORIZE_FIELD_TRIGGER',
          expect.objectContaining({
            field: expect.objectContaining({ name: 'message' }),
            fieldValue: 'connection ended',
            query,
            openInNewTab: onOpenInNewTab,
          })
        );
      }
    });

    it('hides filters on computed columns when requested and keeps the configured copy converter', async () => {
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          hideFilteringOnComputedColumns
          columns={['name']}
          dataSource={createMockEsqlSource([
            { name: 'name', type: 'string', esType: 'keyword', source: 'esql-result' },
          ])}
          copyValueConverters={{ name: ({ row }) => `City ${row.id}` }}
        />
      );
      const cell = await enterCell('Bergen');
      expect(cell.queryByRole('button', { name: /Filter/ })).not.toBeInTheDocument();
      await userEvent.click(cell.getByRole('button', { name: 'Copy value' }));
      expect(copyToClipboard).toHaveBeenCalledWith('City bergen');
    });

    it.each([
      { handling: 'append', visibleCellActions: undefined },
      { handling: 'replace', visibleCellActions: undefined },
      { handling: 'append', visibleCellActions: 3 },
    ] as const)(
      'uses $handling for compatible trigger actions with visibleCellActions=$visibleCellActions',
      async ({ handling, visibleCellActions }) => {
        const props = getRendererProps();
        const execute = jest.fn().mockResolvedValue(undefined);
        const getTriggerCompatibleActions = jest.fn().mockResolvedValue([
          createAction({
            id: 'inspect',
            type: 'inspect',
            getDisplayName: () => 'Inspect value',
            getIconType: () => 'inspect',
            execute,
          }),
        ]);
        const uiActions = { ...servicesMock.uiActions, getTriggerCompatibleActions };
        render(
          <DataTableWithI18n
            {...props}
            useDiscoverDataGrid
            columns={['name']}
            services={{ ...props.services, uiActions }}
            cellActionsTriggerId="myTrigger"
            cellActionsHandling={handling}
            visibleCellActions={visibleCellActions}
            cellActionsMetadata={{ queryId: 'query-1' }}
          />
        );
        const cell = await enterCell('Tromsø');
        const actions =
          visibleCellActions === undefined
            ? cell
            : within(await screen.findByRole('dialog', { name: 'Cell details' }));
        const action = await actions.findByRole('button', { name: 'Inspect value' });
        expect(cell.queryByRole('button', { name: 'Inspect value' })).toBe(
          visibleCellActions === undefined ? action : null
        );
        const metadata = { dataViewId: props.dataView.id, queryId: 'query-1' };
        expect(getTriggerCompatibleActions).toHaveBeenCalledWith('myTrigger', {
          trigger: { id: 'myTrigger' },
          metadata,
          data: [{ field: expect.objectContaining({ name: 'name' }) }],
        });
        expect(Boolean(cell.queryByRole('button', { name: 'Copy value' }))).toBe(
          handling === 'append'
        );
        await userEvent.click(action);
        expect(execute).toHaveBeenCalledWith({
          trigger: { id: 'myTrigger' },
          metadata,
          data: [{ field: expect.objectContaining({ name: 'name' }), value: 'Tromso' }],
          nodeRef: { current: cell.getByText('Tromsø') },
        });
      }
    );

    it('drops the previous trigger actions while checking compatibility for a new trigger', async () => {
      const props = getRendererProps();
      const pending = Promise.withResolvers<Action[]>();
      const getTriggerCompatibleActions = jest
        .fn()
        .mockResolvedValueOnce([
          createAction({
            id: 'previous',
            type: 'previous',
            getDisplayName: () => 'Previous action',
            execute: jest.fn(),
          }),
        ])
        .mockReturnValueOnce(pending.promise);
      const services = {
        ...props.services,
        uiActions: { ...servicesMock.uiActions, getTriggerCompatibleActions },
      };
      const table = (triggerId: string) => (
        <DataTableWithI18n
          {...props}
          columns={['name']}
          useDiscoverDataGrid
          services={services}
          cellActionsTriggerId={triggerId}
        />
      );
      const { rerender } = render(table('first'));
      const cell = await enterCell('Bergen');
      expect(await cell.findByRole('button', { name: 'Previous action' })).toBeVisible();

      rerender(table('second'));
      expect(screen.queryByRole('button', { name: 'Previous action' })).not.toBeInTheDocument();
      await act(async () => pending.resolve([]));
      const current = await enterCell('Bergen');
      expect(current.getByRole('button', { name: 'Copy value' })).toBeVisible();
      expect(getTriggerCompatibleActions).toHaveBeenCalledTimes(2);
    });

    it.each(['print', 'non-interactive'] as const)(
      'omits cell actions and trigger lookups in %s mode',
      async (renderMode) => {
        const props = getRendererProps();
        const getTriggerCompatibleActions = jest.fn().mockResolvedValue([]);
        render(
          <DataTableWithI18n
            {...props}
            useDiscoverDataGrid
            visibleCellActions={3}
            renderMode={renderMode}
            externalCustomRenderers={{
              name: ({ row, isExpandable }) => (
                <span>
                  {row.id} {isExpandable ? 'expandable' : 'read-only'}
                </span>
              ),
            }}
            services={{
              ...props.services,
              uiActions: { ...servicesMock.uiActions, getTriggerCompatibleActions },
            }}
            cellActionsTriggerId="myTrigger"
          />
        );
        const cell = await enterCell('bergen read-only');
        expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
        expect(cell.queryByRole('group', { name: 'Cell actions' })).not.toBeInTheDocument();
        expect(getTriggerCompatibleActions).not.toHaveBeenCalled();
      }
    );

    it('respects restored selection and server order without paging ES|QL results', async () => {
      const props: UnifiedDataTableProps = {
        ...getRendererProps(),
        isPaginationEnabled: false,
        rowsPerPageState: 1,
        sort: [['bytes', 'asc']],
        isInMemorySortEnabled: false,
        initialState: { isFilterActive: true, selectedDocsMap: { bergen: true, oslo: true } },
      };
      render(<DataTableWithI18n {...props} useDiscoverDataGrid />);
      expect(await screen.findByRole('gridcell', { name: 'Oslo' })).toBeVisible();
      expect(screen.queryByText('Tromsø')).not.toBeInTheDocument();
      expect(getDisplayedDocNr()).toBe(2);

      await userEvent.click(screen.getByRole('button', { name: 'View details for document 1' }));
      expect(props.setExpandedDoc).toHaveBeenCalledWith(rows[0]);
    });

    it('keeps ES|QL results with a repeated document ID distinct through sorting', async () => {
      const results = [
        { _index: 'i', _id: '1', name: 'Oslo', bytes: 42 },
        { _index: 'i', _id: '1', name: 'Bergen', bytes: 42 },
      ].map((raw) => ({ id: getDocId(raw), raw, flattened: raw }));
      const setExpandedDoc = jest.fn();
      const props = {
        ...getRendererProps(),
        isPaginationEnabled: false,
        rows: results,
        setExpandedDoc,
        useDiscoverDataGrid: true,
      };
      const { rerender } = render(<DataTableWithI18n {...props} />);
      const bergen = await screen.findByRole('gridcell', { name: 'Bergen' });
      const oslo = screen.getByRole('gridcell', { name: 'Oslo' });
      expect(oslo).toBeVisible();
      expect(bergen).toBeVisible();
      expect(oslo).toAppearBefore(bergen);
      expect(screen.getByTestId('unifiedDataTableDiscoverGrid')).toBeVisible();
      await userEvent.click(bergen);

      rerender(<DataTableWithI18n {...props} sort={[['name', 'asc']]} />);
      const firstCity = screen.getByRole('gridcell', { name: 'Bergen' });
      expect(firstCity).toAppearBefore(screen.getByRole('gridcell', { name: 'Oslo' }));
      expect(firstCity).toHaveFocus();
      const setData = jest.fn();
      fireEvent.copy(firstCity, { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith('text/plain', 'Bergen');
      await userEvent.click(screen.getByRole('button', { name: 'View details for document 1' }));
      expect(setExpandedDoc.mock.calls[0][0]).toBe(results[1]);
      expect(results.map(({ id }) => id)).toEqual(['i::1::', 'i::1::']);

      const first = screen.getByRole('checkbox', { name: "Select document '1'" });
      const second = screen.getByRole('checkbox', { name: "Select document '2'" });
      expect(first.id).not.toBe(second.id);
      await userEvent.click(first);
      expect(first).toBeChecked();
      expect(second).toBeChecked();
    });

    it('opens the reordered record, copies from the right page and returns to EUI with the selection', async () => {
      const props: UnifiedDataTableProps = {
        ...getRendererProps(),
        rowsPerPageState: 1,
        rowsPerPageOptions: [1, 3],
        copyValueConverters: { name: ({ row }) => `City ${row.id}` },
        sort: [['bytes', 'asc']],
      };
      const { rerender } = render(<DataTableWithI18n {...props} useDiscoverDataGrid />);
      expect(await screen.findByRole('grid', { name: 'Documents' })).toBe(
        screen.getByTestId('unifiedDataTableDiscoverGrid')
      );
      expect(screen.getByRole('gridcell', { name: 'Oslo' })).toBeVisible();
      expect(screen.queryByText('Bergen')).not.toBeInTheDocument();

      const sorted: UnifiedDataTableProps = { ...props, sort: [['bytes', 'desc']] };
      rerender(<DataTableWithI18n {...sorted} useDiscoverDataGrid />);
      expect(screen.getByRole('gridcell', { name: 'Tromsø' })).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'View details for document 1' }));
      expect(props.setExpandedDoc).toHaveBeenCalledWith(rows[2]);
      expect(mockEuiDataGrid).not.toHaveBeenCalled();

      await userEvent.click(screen.getByTestId('pagination-button-1'));
      const city = screen.getByRole('gridcell', { name: 'Bergen' });
      await userEvent.click(city);
      const setData = jest.fn();
      fireEvent.copy(city, { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith('text/plain', 'City bergen');
      expect(getDisplayedDocNr()).toBe(3);
      await userEvent.click(screen.getByRole('checkbox', { name: "Select document '2'" }));

      rerender(<DataTableWithI18n {...sorted} useDiscoverDataGrid={false} />);
      expect(screen.getByTestId('docTable')).toBeVisible();
      expect(screen.queryByTestId('unifiedDataTableDiscoverGrid')).not.toBeInTheDocument();
      expect(await screen.findByText('Bergen')).toBeVisible();
      expect(screen.getByTestId('dscGridSelectDoc-bergen')).toBeChecked();
      expect(getSelectedDocNr()).toBe(1);
    });
  });

  describe('Document selection', () => {
    it(
      'no documents are selected initially',
      async () => {
        await renderComponent();

        expect(getSelectedDocNr()).toBe(0);
        expect(getDisplayedDocNr()).toBe(5);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'Allows selection/deselection of multiple documents',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        expect(getSelectedDocNr()).toBe(1);

        await toggleDocSelection(esHitsMock[1]);
        expect(getSelectedDocNr()).toBe(2);

        await toggleDocSelection(esHitsMock[1]);
        expect(getSelectedDocNr()).toBe(1);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'deselection of all selected documents',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        await toggleDocSelection(esHitsMock[1]);
        expect(getSelectedDocNr()).toBe(2);

        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridClearSelectedDocuments');
        expect(getSelectedDocNr()).toBe(0);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'showing only selected documents and undo selection',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        await toggleDocSelection(esHitsMock[1]);
        expect(getSelectedDocNr()).toBe(2);

        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridShowSelectedDocuments');
        expect(getDisplayedDocNr()).toBe(2);

        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridShowAllDocuments');
        expect(getDisplayedDocNr()).toBe(5);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'showing selected documents, underlying data changes, all documents are displayed, selection is gone',
      async () => {
        const { rerender } = await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        await toggleDocSelection(esHitsMock[1]);
        expect(getSelectedDocNr()).toBe(2);

        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridShowSelectedDocuments');
        expect(getDisplayedDocNr()).toBe(2);

        rerender(
          <DataTableWithI18n
            {...getProps()}
            rows={[
              {
                _index: 'i',
                _id: '6',
                _score: 1,
                _source: {
                  date: '2020-20-02T12:12:12.128',
                  name: 'test6',
                  extension: 'doc',
                  bytes: 50,
                },
              },
            ].map((row) => buildDataTableRecord(row, dataViewMock))}
          />
        );

        expect(getDisplayedDocNr()).toBe(1);
        expect(getSelectedDocNr()).toBe(0);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'showing only selected documents and remove filter deselecting each doc manually',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridShowSelectedDocuments');
        expect(getDisplayedDocNr()).toBe(1);

        await toggleDocSelection(esHitsMock[0]);
        expect(getDisplayedDocNr()).toBe(5);

        await toggleDocSelection(esHitsMock[0]);
        expect(getDisplayedDocNr()).toBe(5);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'copying selected documents to clipboard as JSON',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[0]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('dscGridCopySelectedDocumentsJSON');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            '[{"_index":"i","_id":"1","_score":1,"_type":"_doc","_source":{"date":"2020-20-01T12:12:12.123","message":"test1","bytes":20}}]'
          );
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'copying selected documents to clipboard as text',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[2]);
        await toggleDocSelection(esHitsMock[1]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('unifiedDataTableCopyRowsAsText');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            '"\'@timestamp"\t"_index"\t"_score"\tbytesDisplayName\tdate\textension\tmessage\tname\n-\ti\t1\t-\t"2020-20-01T12:12:12.124"\tjpg\t-\ttest2\n-\ti\t1\t50\t"2020-20-01T12:12:12.124"\tgif\t-\ttest3'
          );
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'copying selected columns to clipboard as text',
      async () => {
        await renderComponent({ ...getProps(), columns: ['date', 'extension', 'name'] });

        await toggleDocSelection(esHitsMock[2]);
        await toggleDocSelection(esHitsMock[1]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('unifiedDataTableCopyRowsAsText');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            '"\'@timestamp"\tdate\textension\tname\n-\t"2020-20-01T12:12:12.124"\tjpg\ttest2\n-\t"2020-20-01T12:12:12.124"\tgif\ttest3'
          );
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'copying selected documents to clipboard as markdown',
      async () => {
        await renderComponent();

        await toggleDocSelection(esHitsMock[2]);
        await toggleDocSelection(esHitsMock[1]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('unifiedDataTableCopyRowsAsMarkdown');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            `| @timestamp | _index | _score | bytesDisplayName | date | extension | message | name |
| --- | --- | --- | --- | --- | --- | --- | --- |
| - | i | 1 | - | 2020-20-01T12:12:12.124 | jpg | - | test2 |
| - | i | 1 | 50 | 2020-20-01T12:12:12.124 | gif | - | test3 |`
          );
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('edit field button', () => {
    it(
      'should render the edit field button if onFieldEdited is provided',
      async () => {
        await renderDataTable({ columns: ['message'], onFieldEdited: jest.fn() });

        expect(
          screen.queryByTestId('dataGridHeaderCellActionGroup-message')
        ).not.toBeInTheDocument();

        await userEvent.click(screen.getByTestId('dataGridHeaderCellActionButton-message'));

        expect(screen.getByTestId('dataGridHeaderCellActionGroup-message')).toBeVisible();
        expect(screen.getByTestId('gridEditFieldButton')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not render the edit field button if onFieldEdited is not provided',
      async () => {
        await renderDataTable({ columns: ['message'] });

        expect(
          screen.queryByTestId('dataGridHeaderCellActionGroup-message')
        ).not.toBeInTheDocument();

        await userEvent.click(screen.getByTestId('dataGridHeaderCellActionButton-message'));

        expect(screen.getByTestId('dataGridHeaderCellActionGroup-message')).toBeVisible();
        expect(screen.queryByTestId('gridEditFieldButton')).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('cellActionsTriggerId', () => {
    it(
      'should call useDataGridColumnsCellActions with empty params when no cellActionsTriggerId is provided',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['message'],
          onFieldEdited: jest.fn(),
        });

        expect(mockUseDataGridColumnsCellActions).toHaveBeenCalledWith({
          dataGridRef: expect.any(Object),
          disableCellActions: false,
          fields: undefined,
          getCellValue: expect.any(Function),
          metadata: {
            dataViewId: 'the-data-view-id',
            someKey: 'someValue',
          },
          triggerId: undefined,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should call useDataGridColumnsCellActions properly when cellActionsTriggerId defined',
      async () => {
        await renderComponent({
          ...getProps(),
          cellActionsTriggerId: 'test',
          columns: ['message'],
          onFieldEdited: jest.fn(),
        });

        expect(mockUseDataGridColumnsCellActions).toHaveBeenCalledWith({
          dataGridRef: expect.any(Object),
          disableCellActions: false,
          fields: [
            dataViewMock.getFieldByName('@timestamp')?.toSpec(),
            dataViewMock.getFieldByName('message')?.toSpec(),
          ],
          getCellValue: expect.any(Function),
          metadata: {
            dataViewId: 'the-data-view-id',
            someKey: 'someValue',
          },
          triggerId: 'test',
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('sorting', () => {
    const getColumnActions = (name: string) =>
      screen.getByTestId(`dataGridHeaderCellActionButton-${name}`);

    const getCellValuesByColumn = () => {
      const columns = screen
        .getAllByTestId(/^dataGridHeaderCell-/)
        .map((header) => header.dataset.gridcellColumnId!)
        .filter(Boolean);

      const values = screen
        .getAllByTestId('dataGridRowCell')
        .map((cell) => cell.querySelector('.unifiedDataTable__cellValue')?.textContent ?? '');

      return values.reduce<Record<string, string[]>>((acc, value, i) => {
        const column = columns[i % columns.length];

        acc[column] = acc[column] ?? [];
        acc[column].push(value);

        return acc;
      }, {});
    };

    const esqlMessageColumn = [
      { name: 'message', type: 'string', esType: 'keyword', source: 'index' as const },
    ];

    const sortByColumn = async (name: string) => {
      await userEvent.click(getColumnActions(name));
      await waitForEuiPopoverOpen();
      await userEvent.click(screen.getByTitle(/Sort\s+Z-A/im).closest('button')!);
    };

    const copySelectedDocsAsText = async () => {
      await waitFor(() => {
        expect(
          screen.queryByTestId('dataGridHeaderCellActionGroup-message')
        ).not.toBeInTheDocument();
      });

      await userEvent.click(screen.getByTestId('unifiedDataTableSelectionBtn'));
      await waitForEuiPopoverOpen();
      await userEvent.click(screen.getByTestId('unifiedDataTableCopyRowsAsText'), {
        pointerEventsCheck: PointerEventsCheckLevel.Never,
      });
      await waitForEuiPopoverClose();

      return (navigator.clipboard.writeText as jest.Mock).mock.calls.at(-1)![0] as string;
    };

    it(
      'should apply client side sorting in ES|QL mode',
      async () => {
        await renderDataTable({
          columns: ['message'],
          dataSource: createMockEsqlSource(esqlMessageColumn),
          rows: generateEsHits(dataViewMock, 10).map((hit) =>
            buildDataTableRecord(hit, dataViewMock)
          ),
        });

        let values = getCellValuesByColumn();

        expect(values.message).toEqual([
          'message_0',
          'message_1',
          'message_2',
          'message_3',
          'message_4',
          'message_5',
          'message_6',
          'message_7',
          'message_8',
          'message_9',
        ]);

        await sortByColumn('message');

        await waitFor(() => {
          values = getCellValuesByColumn();

          expect(values.message).toEqual([
            'message_9',
            'message_8',
            'message_7',
            'message_6',
            'message_5',
            'message_4',
            'message_3',
            'message_2',
            'message_1',
            'message_0',
          ]);
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not apply client side sorting in ES|QL mode when isInMemorySortEnabled is false',
      async () => {
        await renderDataTable({
          columns: ['message'],
          dataSource: createMockEsqlSource(),
          isInMemorySortEnabled: false,
          rows: generateEsHits(dataViewMock, 10).map((hit) =>
            buildDataTableRecord(hit, dataViewMock)
          ),
        });

        let values = getCellValuesByColumn();

        const initialOrder = [
          'message_0',
          'message_1',
          'message_2',
          'message_3',
          'message_4',
          'message_5',
          'message_6',
          'message_7',
          'message_8',
          'message_9',
        ];

        expect(values.message).toEqual(initialOrder);

        await sortByColumn('message');

        // Rows keep their original (server) order; the table does not re-sort them in memory.
        await waitFor(() => {
          values = getCellValuesByColumn();

          expect(values.message).toEqual(initialOrder);
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not apply client side sorting if not in ES|QL mode',
      async () => {
        await renderDataTable({
          columns: ['message'],
          rows: generateEsHits(dataViewMock, 10).map((hit) =>
            buildDataTableRecord(hit, dataViewMock)
          ),
        });

        let values = getCellValuesByColumn();

        expect(values.message).toEqual([
          'message_0',
          'message_1',
          'message_2',
          'message_3',
          'message_4',
          'message_5',
          'message_6',
          'message_7',
          'message_8',
          'message_9',
        ]);

        await sortByColumn('message');

        await waitFor(() => {
          values = getCellValuesByColumn();

          expect(values.message).toEqual([
            'message_0',
            'message_1',
            'message_2',
            'message_3',
            'message_4',
            'message_5',
            'message_6',
            'message_7',
            'message_8',
            'message_9',
          ]);
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should apply sorting',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['message'],
          sort: [['message', 'desc']],
        });

        expect(getLastEuiDataGridProps().sorting).toEqual({
          onSort: expect.any(Function),
          columns: [{ direction: 'desc', id: 'message' }],
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not apply unknown sorting',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['bytes', 'message'],
          sort: [
            ['bytes', 'desc'],
            ['unknown', 'asc'],
            ['message', 'desc'],
          ],
        });

        expect(getLastEuiDataGridProps().sorting).toEqual({
          columns: [
            { direction: 'desc', id: 'bytes' },
            { direction: 'desc', id: 'message' },
          ],
          onSort: expect.any(Function),
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it('should keep showing the current sort as read-only when sorting is disabled', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['message'],
        sort: [['message', 'desc']],
        isSortEnabled: false,
      });

      expect(getLastEuiDataGridProps().sorting).toEqual({
        onSort: expect.any(Function),
        columns: [{ direction: 'desc', id: 'message' }],
      });
    });

    it(
      'sorting should preserve the selected documents when copying them to clipboard',
      async () => {
        const hits = generateEsHits(dataViewMock, 10);

        await renderDataTable({
          columns: ['message'],
          dataSource: createMockEsqlSource(esqlMessageColumn),
          rows: hits.map((hit) => buildDataTableRecord(hit, dataViewMock)),
        });

        await waitFor(() => {
          expect(getCellValuesByColumn().message?.[0]).toBe('message_0');
        });

        await userEvent.click(screen.getByTestId(`dscGridSelectDoc-${getDocId(hits[0])}`));

        const clipboardTextBeforeSorting = await copySelectedDocsAsText();

        await sortByColumn('message');

        await waitFor(() => {
          expect(getCellValuesByColumn().message?.[0]).toBe('message_9');
        });

        const clipboardTextAfterSorting = await copySelectedDocsAsText();

        expect(clipboardTextAfterSorting).toBe(clipboardTextBeforeSorting);
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('display settings', () => {
    it(
      'should set allowRowHeight to true if onUpdateRowHeight is provided',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateRowHeight: jest.fn(),
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          additionalControls: null,
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
          showDisplaySelector: {
            allowDensity: false,
            allowResetButton: false,
            allowRowHeight: true,
            customRender: expect.any(Function),
          },
          showFullScreenSelector: true,
          showKeyboardShortcuts: true,
          showSortSelector: true,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should set allowRowHeight to false if onUpdateRowHeight is not provided',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateRowHeight: undefined,
          onUpdateSampleSize: jest.fn(),
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          additionalControls: null,
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
          showDisplaySelector: {
            allowDensity: false,
            allowResetButton: false,
            allowRowHeight: false,
            customRender: expect.any(Function),
          },
          showFullScreenSelector: true,
          showKeyboardShortcuts: true,
          showSortSelector: true,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should set allowDensity to true if onUpdateDataGridDensity is provided',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateDataGridDensity: jest.fn(),
          onUpdateRowHeight: jest.fn(),
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          additionalControls: null,
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
          showDisplaySelector: {
            allowDensity: true,
            allowResetButton: false,
            allowRowHeight: true,
            customRender: expect.any(Function),
          },
          showFullScreenSelector: true,
          showKeyboardShortcuts: true,
          showSortSelector: true,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should set allowDensity to false if onUpdateDataGridDensity is not provided',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateDataGridDensity: undefined,
          onUpdateRowHeight: jest.fn(),
          onUpdateSampleSize: jest.fn(),
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          additionalControls: null,
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
          showDisplaySelector: {
            allowDensity: false,
            allowResetButton: false,
            allowRowHeight: true,
            customRender: expect.any(Function),
          },
          showFullScreenSelector: true,
          showKeyboardShortcuts: true,
          showSortSelector: true,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should hide display settings if no handlers provided',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateRowHeight: undefined,
          onUpdateSampleSize: undefined,
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          additionalControls: null,
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
          showDisplaySelector: undefined,
          showFullScreenSelector: true,
          showKeyboardShortcuts: true,
          showSortSelector: true,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should keep Columns selector available in summary-only mode',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: [],
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          showColumnSelector: {
            allowHide: false,
            allowReorder: true,
          },
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should hide Columns and Sort toolbar controls in JSON source mode',
      async () => {
        await renderComponent({
          ...getProps(),
          documentsDisplayModeState: 'json',
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          showColumnSelector: false,
          showSortSelector: false,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should hide the Sort toolbar control when showSortSelector is false without disabling column sorting',
      async () => {
        await renderComponent({
          ...getProps(),
          isSortEnabled: true,
          showSortSelector: false,
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          showSortSelector: false,
        });
        expect(getLastEuiDataGridProps().sorting).toEqual(
          expect.objectContaining({
            onSort: expect.any(Function),
          })
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should keep the Sort toolbar control hidden when sorting is disabled',
      async () => {
        await renderComponent({
          ...getProps(),
          isSortEnabled: false,
          showSortSelector: true,
        });

        expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
          showSortSelector: false,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('custom control columns', () => {
    it(
      'should be able to customise the leading controls',
      async () => {
        await renderComponent({
          ...getProps(),
          expandedDoc: {
            id: 'test',
            raw: {
              _index: 'test_i',
              _id: 'test',
            },
            flattened: { test: jest.fn() },
          },
          renderDocumentView: jest.fn(),
          rowAdditionalLeadingControls: mockRowAdditionalLeadingControls,
          setExpandedDoc: jest.fn(),
        });

        expect(screen.getAllByTestId('exampleRowControl-chartBarVerticalStack')[0]).toBeVisible();

        // The other actions are within the popover
        await userEvent.click(
          screen.getAllByTestId('unifiedDataTable_additionalRowControl_actionsMenu')[0]
        );
        await waitForEuiPopoverOpen();
        expect(screen.getByTestId('exampleRowControl-heart')).toBeVisible();
        expect(screen.getByTestId('exampleRowControl-inspect')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should be able to customise the trailing controls',
      async () => {
        await renderComponent({
          ...getProps(),
          expandedDoc: {
            id: 'test',
            flattened: { test: jest.fn() },
            raw: {
              _index: 'test_i',
              _id: 'test',
            },
          },
          renderDocumentView: jest.fn(),
          setExpandedDoc: jest.fn(),
          trailingControlColumns: testTrailingControlColumns,
        });

        expect(screen.getAllByTestId('test-trailing-column-popover-button')[0]).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  it(
    'should render provided in renderDocumentView DocumentView on expand clicked',
    async () => {
      const expandedDoc = {
        id: 'test',
        flattened: { test: jest.fn() },
        raw: {
          _index: 'test_i',
          _id: 'test',
        },
      };

      const renderDocumentViewMock = jest.fn((hit: DataTableRecord) => (
        <div data-test-subj="test-document-view">{hit.id}</div>
      ));

      const setExpandedDocMock = jest.fn();

      await renderComponent({
        ...getProps(),
        expandedDoc,
        renderDocumentView: renderDocumentViewMock,
        setExpandedDoc: setExpandedDocMock,
      });

      await userEvent.click(screen.getAllByTestId('docTableExpandToggleColumn')[0]);

      expect(screen.getByTestId('test-document-view')).toBeVisible();
      expect(renderDocumentViewMock).toHaveBeenLastCalledWith(
        expandedDoc,
        getProps().rows,
        ['_source'],
        undefined
      );
    },
    EXTENDED_JEST_TIMEOUT
  );

  it(
    'should give renderDocumentView the data source',
    async () => {
      const dataSource = await EsqlSource.create({
        query: 'FROM test_i | EVAL testField = 1',
        resultColumns: [{ id: 'testField', name: 'testField', meta: { type: 'number' } }],
      });
      const { rows } = getProps();
      const expandedDoc = rows?.[0];
      const renderDocumentViewMock = jest.fn((hit: DataTableRecord) => (
        <div data-test-subj="test-document-view">{hit.id}</div>
      ));

      await renderComponent({
        ...getProps(),
        dataSource,
        expandedDoc,
        renderDocumentView: renderDocumentViewMock,
        setExpandedDoc: jest.fn(),
      });

      expect(renderDocumentViewMock).toHaveBeenLastCalledWith(
        expandedDoc,
        rows,
        ['_source'],
        dataSource
      );
    },
    EXTENDED_JEST_TIMEOUT
  );

  it(
    'should provide, clear, and re-provide document view metadata when rendered externally',
    async () => {
      const rows = esHitsMock.map((hit) => buildDataTableRecord(hit, dataViewMock));
      const [expandedDoc] = rows;
      const setRenderDocumentViewMeta = jest.fn();

      const props = {
        ...getProps(),
        expandedDoc,
        renderDocumentView: 'external',
        rows,
        setExpandedDoc: jest.fn(),
        setRenderDocumentViewMeta,
      } satisfies UnifiedDataTableProps;

      const { rerender } = await renderComponent(props);

      await waitFor(() => {
        expect(setRenderDocumentViewMeta).toHaveBeenLastCalledWith({
          displayedColumns: ['_source'],
          displayedRows: rows,
        });
      });

      setRenderDocumentViewMeta.mockClear();

      rerender(<DataTableWithI18n {...props} expandedDoc={undefined} />);

      await waitFor(() => {
        expect(setRenderDocumentViewMeta).toHaveBeenLastCalledWith(undefined);
      });

      setRenderDocumentViewMeta.mockClear();

      rerender(<DataTableWithI18n {...props} expandedDoc={expandedDoc} />);

      await waitFor(() => {
        expect(setRenderDocumentViewMeta).toHaveBeenLastCalledWith({
          displayedColumns: ['_source'],
          displayedRows: rows,
        });
      });
    },
    EXTENDED_JEST_TIMEOUT
  );

  describe('externalAdditionalControls', () => {
    it(
      'should render external additional toolbar controls',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['message'],
          externalAdditionalControls: <EuiButton data-test-subj="test-additional-control" />,
        });

        expect(screen.getByTestId('test-additional-control')).toBeVisible();
        expect(screen.getByTestId('dataGridColumnSelectorButton')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('externalCustomRenderers', () => {
    it(
      'should render only host column with the custom renderer, message should be rendered with the default cell renderer',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['message', 'host'],
          externalCustomRenderers: {
            host: (props: EuiDataGridCellValueElementProps) => (
              <div data-test-subj={`test-renderer-${props.columnId}`}>{props.columnId}</div>
            ),
          },
        });

        expect(screen.getAllByTestId('test-renderer-host')[0]).toBeVisible();
        expect(screen.queryByTestId('test-renderer-message')).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('copyValueConverters', () => {
    it(
      'should use copy value converters when copying selected rows as text and markdown',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['extension', 'name'],
          copyValueConverters: {
            name: ({ row }) => `converted:${String(row.flattened.name ?? '')}`,
          },
        });

        await toggleDocSelection(esHitsMock[2]);
        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('unifiedDataTableCopyRowsAsText');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            '"\'@timestamp"\textension\tname\n-\tgif\t"converted:test3"'
          );
        });

        await openSelectedDocumentsMenu();
        await clickSelectedDocumentsMenuAction('unifiedDataTableCopyRowsAsMarkdown');

        await waitFor(() => {
          expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            '| @timestamp | extension | name |\n| --- | --- | --- |\n| - | gif | converted:test3 |'
          );
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('renderCustomGridBody', () => {
    it(
      'should render custom grid body for each row',
      async () => {
        await renderComponent({
          ...getProps(),
          columns: ['message', 'host'],
          trailingControlColumns: [
            {
              id: 'row-details',

              // The header cell should be visually hidden, but available to screen readers
              width: 0,
              headerCellRender: () => <></>,
              headerCellProps: { className: 'euiScreenReaderOnly' },

              // The footer cell can be hidden to both visual & SR users, as it does not contain meaningful information
              footerCellProps: { style: { display: 'none' } },

              // When rendering this custom cell, we'll want to override
              // the automatic width/heights calculated by EuiDataGrid
              rowCellRender: jest.fn(),
            },
          ],
          renderCustomGridBody: (props: EuiDataGridCustomBodyProps) => (
            <div data-test-subj="test-renderer-custom-grid-body">
              <EuiButton />
            </div>
          ),
        });

        expect(screen.getByTestId('test-renderer-custom-grid-body')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('renderCustomToolbar', () => {
    it(
      'should render a custom toolbar',
      async () => {
        let toolbarParams: Record<string, unknown> = {};
        let gridParams: Record<string, unknown> = {};

        const renderCustomToolbarMock = jest.fn((props) => {
          toolbarParams = props.toolbarProps;
          gridParams = props.gridProps;

          return <div data-test-subj="custom-toolbar">Custom layout</div>;
        });

        await renderComponent({
          ...getProps(),
          renderCustomToolbar: renderCustomToolbarMock,
        });

        // custom toolbar should be rendered
        expect(screen.getByTestId('custom-toolbar')).toBeVisible();

        expect(renderCustomToolbarMock).toHaveBeenLastCalledWith(
          expect.objectContaining({
            toolbarProps: expect.objectContaining({
              hasRoomForGridControls: true,
            }),
          })
        );

        // the default eui controls should be available for custom rendering
        expect(toolbarParams?.columnSortingControl).toBeTruthy();
        expect(toolbarParams?.keyboardShortcutsControl).toBeTruthy();
        expect(React.isValidElement(toolbarParams?.columnControl)).toBe(true);
        expect((toolbarParams.columnControl as React.ReactElement).type).not.toBe(
          ColumnControlWithSummary
        );
        expect(gridParams?.additionalControls).toBeFalsy();

        // selection controls become available after selecting a document
        await userEvent.click(screen.getByTestId(`dscGridSelectDoc-${getDocId(esHitsMock[0])}`));

        expect(toolbarParams?.keyboardShortcutsControl).toBeTruthy();
        expect(gridParams?.additionalControls).toBeTruthy();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('gridStyleOverride', () => {
    it(
      'should render the grid with the default style if no gridStyleOverride is provided',
      async () => {
        await renderComponent({
          ...getProps(),
        });

        const grid = screen.getByTestId('docTable');

        expect(grid).toHaveClass('euiDataGrid--bordersHorizontal');
        expect(grid).toHaveClass('euiDataGrid--fontSizeSmall');
        expect(grid).toHaveClass('euiDataGrid--paddingSmall');
        expect(grid).toHaveClass('euiDataGrid--rowHoverHighlight');
        expect(grid).toHaveClass('euiDataGrid--headerUnderline');
        expect(grid).toHaveClass('euiDataGrid--stripes');
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render the grid with style override if gridStyleOverride is provided',
      async () => {
        await renderComponent({
          ...getProps(),
          gridStyleOverride: {
            border: 'none',
            rowHover: 'none',
            stripes: false,
          },
        });

        const grid = screen.getByTestId('docTable');

        expect(grid).not.toHaveClass('euiDataGrid--stripes');
        expect(grid).not.toHaveClass('euiDataGrid--rowHoverHighlight');
        expect(grid).toHaveClass('euiDataGrid--bordersNone');
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('rowLineHeightOverride', () => {
    it(
      'should render the grid with the default row line height if no rowLineHeightOverride is provided',
      async () => {
        await renderComponent({
          ...getProps(),
        });

        expect(screen.getAllByTestId('dataGridRowCell')[0]).toHaveStyle({
          lineHeight: '1.6em',
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render the grid with row line height override if rowLineHeightOverride is provided',
      async () => {
        await renderComponent({
          ...getProps(),
          rowLineHeightOverride: '24px',
        });

        expect(screen.getAllByTestId('dataGridRowCell')[0]).toHaveStyle({
          lineHeight: '24px',
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('body cell row height in JSON source mode', () => {
    it(
      'forces the body cell height to auto in JSON mode, overriding the configured line count',
      async () => {
        await renderComponent({
          ...getProps(),
          documentsDisplayModeState: 'json',
          rowHeightState: 2,
        });

        expect(getLastEuiDataGridProps().rowHeightsOptions?.defaultHeight).toBe('auto');
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'respects the configured body cell line count in summary mode',
      async () => {
        await renderComponent({
          ...getProps(),
          documentsDisplayModeState: 'table',
          rowHeightState: 2,
        });

        expect(getLastEuiDataGridProps().rowHeightsOptions?.defaultHeight).toEqual({
          lineCount: 2,
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'shows the "Body cell lines" display setting in summary mode',
      async () => {
        await renderComponent({
          ...getProps(),
          onUpdateRowHeight: jest.fn(),
          onUpdateHeaderRowHeight: jest.fn(),
          documentsDisplayModeState: 'table',
        });

        await userEvent.click(screen.getByTestId('dataGridDisplaySelectorButton'));
        await waitForEuiPopoverOpen();

        expect(screen.getByTestId('unifiedDataTableRowHeightSettings')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('full screen', () => {
    it(
      'applies the full screen styles to the body after switching the documents display mode',
      async () => {
        const props: UnifiedDataTableProps = { ...getProps(), documentsDisplayModeState: 'table' };
        const { rerender } = await renderComponent(props);
        // Enter and exit full screen first, so the initial data grid is watched before it's remounted
        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));
        await waitFor(() =>
          expect(document.body).toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );
        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));
        await waitFor(() =>
          expect(document.body).not.toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );

        rerender(<DataTableWithI18n {...props} documentsDisplayModeState="json" />);
        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));

        await waitFor(() =>
          expect(document.body).toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'keeps the data grid in full screen when switching the documents display mode',
      async () => {
        const onFullScreenChange = jest.fn();
        const props: UnifiedDataTableProps = {
          ...getProps(),
          documentsDisplayModeState: 'table',
          onFullScreenChange,
        };
        const { rerender } = await renderComponent(props);
        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));

        rerender(<DataTableWithI18n {...props} documentsDisplayModeState="json" />);

        expect(screen.getByTestId('dataGridFullScreenButton')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
        expect(onFullScreenChange).toHaveBeenCalledTimes(1);
        expect(onFullScreenChange).toHaveBeenCalledWith(true);
        await waitFor(() =>
          expect(document.body).toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'removes the full screen styles from the body when exiting full screen after switching the documents display mode',
      async () => {
        const onFullScreenChange = jest.fn();
        const props: UnifiedDataTableProps = {
          ...getProps(),
          documentsDisplayModeState: 'table',
          onFullScreenChange,
        };
        const { rerender } = await renderComponent(props);
        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));
        rerender(<DataTableWithI18n {...props} documentsDisplayModeState="json" />);

        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));

        expect(screen.getByTestId('dataGridFullScreenButton')).toHaveAttribute(
          'aria-pressed',
          'false'
        );
        expect(onFullScreenChange).toHaveBeenLastCalledWith(false);
        await waitFor(() =>
          expect(document.body).not.toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('document comparison', () => {
    const closeSelectedRowsMenu = async () => {
      await userEvent.click(await screen.findByTestId('unifiedDataTableSelectionBtn'));
      await waitForEuiPopoverClose();
    };

    const getCellValues = () =>
      Array.from(document.querySelectorAll(`.${CELL_CLASS}`)).map(({ textContent }) => textContent);

    const getColumnHeaders = () =>
      screen
        .getAllByTestId(/^dataGridHeaderCell-/)
        .map((header) => header.querySelector('.euiDataGridHeaderCell__content')?.textContent);

    const getCompareDocumentsButton = () =>
      screen.queryByTestId('unifiedDataTableCompareSelectedDocuments');

    const getFieldColumns = () =>
      screen
        .queryAllByTestId('unifiedDataTableComparisonFieldName')
        .map(({ textContent }) => textContent);

    const getFullScreenButton = () => screen.queryByTestId('dataGridFullScreenButton');

    const getSelectedDocumentsButton = () => screen.queryByTestId('unifiedDataTableSelectionBtn');

    const goToComparisonMode = async () => {
      await selectDocument(esHitsMock[0]);
      await selectDocument(esHitsMock[1]);
      await openSelectedRowsMenu();

      await userEvent.click(await screen.findByTestId('unifiedDataTableCompareSelectedDocuments'));
      await waitForEuiPopoverClose();
      await screen.findByText('Comparing 2 documents');
      await screen.findByTestId('unifiedDataTableCompareDocuments');
    };

    const openSelectedRowsMenu = async () => {
      await userEvent.click(await screen.findByTestId('unifiedDataTableSelectionBtn'));
      await waitForEuiPopoverOpen();
      await screen.findAllByText('Clear selection');
    };

    const selectDocument = async (document: EsHitRecord) =>
      await userEvent.click(screen.getByTestId(`dscGridSelectDoc-${getDocId(document)}`));

    it(
      'should not allow comparison if less than 2 documents are selected',
      async () => {
        await renderDataTable({ enableComparisonMode: true });

        expect(getSelectedDocumentsButton()).not.toBeInTheDocument();

        await selectDocument(esHitsMock[0]);
        expect(getSelectedDocumentsButton()).toBeVisible();

        await openSelectedRowsMenu();
        expect(getCompareDocumentsButton()).not.toBeInTheDocument();
        await closeSelectedRowsMenu();

        await selectDocument(esHitsMock[1]);
        expect(getSelectedDocumentsButton()).toBeVisible();

        await openSelectedRowsMenu();
        await waitFor(() => {
          expect(getCompareDocumentsButton()).toBeVisible();
        });
        await closeSelectedRowsMenu();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not allow comparison if comparison mode is disabled',
      async () => {
        await renderDataTable({ enableComparisonMode: false });

        await selectDocument(esHitsMock[0]);
        await selectDocument(esHitsMock[1]);

        await openSelectedRowsMenu();
        expect(getCompareDocumentsButton()).not.toBeInTheDocument();
        await closeSelectedRowsMenu();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should allow comparison if 2 or more documents are selected and comparison mode is enabled',
      async () => {
        await renderDataTable({ enableComparisonMode: true });

        await goToComparisonMode();

        expect(getColumnHeaders()).toEqual(['Field', '1', '2']);
        expect(getCellValues()).toEqual(['', '', 'i', 'i', '20', '', '', 'jpg', 'test1', '']);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render a custom comparison grid body when provided',
      async () => {
        await renderDataTable({
          enableComparisonMode: true,
          renderCustomComparisonGridBody: () => (
            <div data-test-subj="test-custom-comparison-grid-body" />
          ),
        });

        await goToComparisonMode();

        expect(screen.getByTestId('test-custom-comparison-grid-body')).toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should decorate the comparison toolbar when provided',
      async () => {
        await renderDataTable({
          enableComparisonMode: true,
          renderCustomComparisonToolbar: ({ toolbar }) => (
            <div data-test-subj="test-decorated-comparison-toolbar">{toolbar}</div>
          ),
        });

        await goToComparisonMode();

        expect(screen.getByTestId('test-decorated-comparison-toolbar')).toContainElement(
          screen.getByTestId('unifiedDataTableComparisonDisplay')
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should stay in full screen when entering and exiting comparison mode',
      async () => {
        const onFullScreenChange = jest.fn();
        await renderDataTable({ enableComparisonMode: true, onFullScreenChange });

        await userEvent.click(screen.getByTestId('dataGridFullScreenButton'));
        expect(onFullScreenChange).toHaveBeenLastCalledWith(true);

        await goToComparisonMode();

        expect(getFullScreenButton()).toHaveAttribute('aria-pressed', 'true');
        await waitFor(() =>
          expect(document.body).toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );

        await userEvent.click(screen.getByTestId('unifiedDataTableExitDocumentComparison'));
        await waitFor(() =>
          expect(screen.queryByTestId('unifiedDataTableCompareDocuments')).not.toBeInTheDocument()
        );

        expect(getFullScreenButton()).toHaveAttribute('aria-pressed', 'true');
        expect(onFullScreenChange).toHaveBeenCalledTimes(1);
        await waitFor(() =>
          expect(document.body).toHaveClass(UNIFIED_DATA_TABLE_FULL_SCREEN_CLASS)
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should show full screen button if showFullScreenButton is true',
      async () => {
        await renderDataTable({ enableComparisonMode: true, showFullScreenButton: true });

        await goToComparisonMode();

        expect(getFullScreenButton()).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should hide full screen button if showFullScreenButton is false',
      async () => {
        await renderDataTable({ enableComparisonMode: true, showFullScreenButton: false });

        await goToComparisonMode();

        expect(getFullScreenButton()).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render selected fields',
      async () => {
        await renderDataTable({ enableComparisonMode: true, columns: ['bytes', 'message'] });

        await goToComparisonMode();

        expect(getFieldColumns()).toEqual(['@timestamp', 'bytesDisplayName', 'message']);
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render all available fields if no fields are selected',
      async () => {
        await renderDataTable({ enableComparisonMode: true });

        await goToComparisonMode();

        expect(getFieldColumns()).toEqual([
          '@timestamp',
          '_index',
          'bytesDisplayName',
          'extension',
          'message',
        ]);
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('getRowIndicator', () => {
    it(
      'should render the color indicator control',
      async () => {
        await renderComponent({
          ...getProps(),
          getRowIndicator: jest.fn(() => ({ color: 'blue', label: 'test' })),
        });

        expect(screen.getByTestId('dataGridHeaderCell-colorIndicator')).toBeVisible();
        expect(screen.getAllByTestId('unifiedDataTableRowColorIndicatorCell')[0]).toHaveAttribute(
          'title',
          'test'
        );
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not render the color indicator control by default',
      async () => {
        await renderComponent({
          ...getProps(),
          getRowIndicator: undefined,
        });

        expect(screen.queryByTestId('dataGridHeaderCell-colorIndicator')).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('columns', () => {
    // Default column width in EUI is hardcoded to 100px for Jest envs
    const EUI_DEFAULT_COLUMN_WIDTH = '100px';

    const getColumnHeader = (name: string) => screen.getByTestId(`dataGridHeaderCell-${name}`);

    const openColumnActions = async (name: string) => {
      const actionsButton = screen.getByTestId(`dataGridHeaderCellActionButton-${name}`);
      await userEvent.click(actionsButton);
      await waitForEuiPopoverOpen();
    };

    const queryColumnHeader = (name: string) => screen.queryByTestId(`dataGridHeaderCell-${name}`);

    it(
      'should reset the last column to auto width if only absolute width columns remain',
      async () => {
        await renderDataTable({
          columns: ['message', 'extension', 'bytes'],
          settings: {
            columns: {
              extension: { width: 50 },
              bytes: { width: 50 },
            },
          },
        });

        expect(getColumnHeader('message')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
        expect(getColumnHeader('extension')).toHaveStyle({ width: '50px' });
        expect(getColumnHeader('bytes')).toHaveStyle({ width: '50px' });

        await openColumnActions('message');
        await userEvent.click(screen.getByTestId('unifiedDataTableRemoveColumn'));
        await waitFor(() => {
          expect(queryColumnHeader('message')).not.toBeInTheDocument();
        });

        expect(getColumnHeader('extension')).toHaveStyle({ width: '50px' });
        expect(getColumnHeader('bytes')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not reset the last column to auto width when there are remaining auto width columns',
      async () => {
        await renderDataTable({
          columns: ['message', 'extension', 'bytes'],
          settings: {
            columns: {
              bytes: { width: 50 },
            },
          },
        });

        expect(getColumnHeader('message')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
        expect(getColumnHeader('extension')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
        expect(getColumnHeader('bytes')).toHaveStyle({ width: '50px' });

        await openColumnActions('message');
        await userEvent.click(screen.getByTestId('unifiedDataTableRemoveColumn'));
        await waitFor(() => {
          expect(queryColumnHeader('message')).not.toBeInTheDocument();
        });

        expect(getColumnHeader('extension')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
        expect(getColumnHeader('bytes')).toHaveStyle({ width: '50px' });
      },
      EXTENDED_JEST_TIMEOUT
    );

    describe('given a column with absolute width', () => {
      describe('when it is the time column', () => {
        it('should use default time column width when resetting', async () => {
          await renderDataTable({
            columns: [],
            settings: {
              columns: {
                '@timestamp': { width: 50 },
              },
            },
          });

          expect(getColumnHeader('@timestamp')).toHaveStyle({ width: '50px' });

          await openColumnActions('@timestamp');
          await userEvent.click(screen.getByTestId('unifiedDataTableResetColumnWidth'));

          expect(getColumnHeader('@timestamp')).toHaveStyle({
            width: `${defaultTimeColumnWidth}px`,
          });
        });
      });

      describe('when it is not the time column', () => {
        it('should use EUI default column width when resetting', async () => {
          await renderDataTable({
            columns: ['extension'],
            settings: {
              columns: {
                extension: { width: 50 },
              },
            },
          });

          expect(getColumnHeader('extension')).toHaveStyle({ width: '50px' });

          await openColumnActions('extension');
          await userEvent.click(screen.getByTestId('unifiedDataTableResetColumnWidth'));

          expect(getColumnHeader('extension')).toHaveStyle({
            width: EUI_DEFAULT_COLUMN_WIDTH,
          });
        });
      });
    });

    describe('given a column without absolute width', () => {
      it('should not show the reset width button', async () => {
        await renderDataTable({ columns: ['message'] });

        expect(getColumnHeader('message')).toHaveStyle({ width: EUI_DEFAULT_COLUMN_WIDTH });
        await openColumnActions('message');

        expect(screen.queryByTestId('unifiedDataTableResetColumnWidth')).not.toBeInTheDocument();
      });
    });

    it(
      'should have columnVisibility configuration',
      async () => {
        await renderComponent({
          ...getProps(),
          canDragAndDropColumns: true,
          columns: ['message'],
        });

        expect(getLastEuiDataGridProps().columnVisibility).toEqual({
          canDragAndDropColumns: true,
          setVisibleColumns: expect.any(Function),
          visibleColumns: ['@timestamp', 'message'],
        });
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should disable drag&drop if Summary is present',
      async () => {
        await renderComponent({
          ...getProps(),
          canDragAndDropColumns: true,
          columns: [],
        });

        expect(getLastEuiDataGridProps().columnVisibility).toEqual({
          canDragAndDropColumns: false,
          setVisibleColumns: expect.any(Function),
          visibleColumns: ['@timestamp', '_source'],
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('pagination', () => {
    const onChangePageMock = jest.fn();

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should effect pageIndex change', async () => {
      await renderComponent({
        ...getProps(),
        rowsPerPageOptions: [1, 5],
        rowsPerPageState: 1,
        onUpdatePageIndex: onChangePageMock,
      });

      expect(screen.getByTestId('pagination-button-1')).toBeVisible();

      onChangePageMock.mockClear();

      await userEvent.click(screen.getByTestId('pagination-button-1'));
      expect(onChangePageMock).toHaveBeenNthCalledWith(1, 1);
    });

    it('should effect pageIndex change when itemsPerPage has been changed', async () => {
      /*
       * Use Case:
       *
       * Let's say we have 4 pages and we are on page 1 with 1 item per page.
       * Now if we change items per page to 4, it should automatically change the pageIndex to 0.
       *
       * */
      const props = {
        ...getProps(),
        rowsPerPageOptions: [1, 4],
        rowsPerPageState: 1,
        onUpdatePageIndex: onChangePageMock,
      };

      const { rerender } = await renderComponent(props);

      expect(screen.getByTestId('pagination-button-4')).toBeVisible();

      onChangePageMock.mockClear();

      // go to last page
      await userEvent.click(screen.getByTestId('pagination-button-4'));
      expect(onChangePageMock).toHaveBeenNthCalledWith(1, 4);

      onChangePageMock.mockClear();

      // Change items per Page so that pageIndex automatically changes.
      expect(screen.getByTestId('tablePaginationPopoverButton')).toHaveTextContent(
        'Rows per page: 1'
      );

      await userEvent.click(screen.getByTestId('tablePaginationPopoverButton'));
      rerender(<DataTableWithI18n {...props} rowsPerPageState={5} />);

      await waitFor(() => {
        expect(screen.getByTestId('tablePaginationPopoverButton')).toHaveTextContent(
          'Rows per page: 5'
        );
      });

      expect(onChangePageMock).toHaveBeenNthCalledWith(1, 0);
    });

    it('renders no pagination toolbar in singlePage mode', async () => {
      await renderComponent({
        ...getProps(),
        rowsPerPageOptions: [1, 5],
        rowsPerPageState: 1,
        paginationMode: 'singlePage',
      });

      expect(screen.queryByTestId('tablePaginationPopoverButton')).toBeNull();
      expect(screen.queryByTestId('pagination-button-previous')).toBeNull();
      expect(screen.queryByTestId('pagination-button-next')).toBeNull();
    });
  });

  // Covers `useScrollToExpandedDoc` through the real grid rather than in isolation, since it
  // depends on the grid's pagination and imperative API. These assert the paging half only:
  // jsdom exposes grid pagination but not EUI's imperative virtualized scrolling API,
  // so scrolling and retry behavior are covered by the focused hook tests instead.
  describe('scrolling to the expanded document', () => {
    const rows = esHitsMock.map((hit) => buildDataTableRecord(hit, dataViewMock));
    const onChangePageMock = jest.fn();

    beforeEach(() => {
      onChangePageMock.mockClear();
    });

    const getPagedProps = (): UnifiedDataTableProps => ({
      ...getProps(),
      rows,
      rowsPerPageOptions: [1, 5],
      rowsPerPageState: 1,
      onUpdatePageIndex: onChangePageMock,
      setExpandedDoc: jest.fn(),
      renderDocumentView: jest.fn(),
    });

    it('should page to the expanded document when it is not on the current page', async () => {
      const props = getPagedProps();
      const { rerender } = await renderComponent(props);

      onChangePageMock.mockClear();

      rerender(<DataTableWithI18n {...props} expandedDoc={rows[2]} />);

      await waitFor(() => {
        expect(onChangePageMock).toHaveBeenCalledWith(2);
      });

      // Scrolling retries must not repeat the page change.
      expect(onChangePageMock).toHaveBeenCalledTimes(1);
    });

    it('should page to the expanded document once it arrives in the results', async () => {
      const props = { ...getPagedProps(), rows: rows.slice(0, 1), expandedDoc: rows[2] };
      const { rerender } = await renderComponent(props);

      expect(onChangePageMock).not.toHaveBeenCalled();

      rerender(<DataTableWithI18n {...props} rows={rows} />);

      await waitFor(() => {
        expect(onChangePageMock).toHaveBeenCalledWith(2);
      });
    });

    it('should not page when the expanded document is already on the current page', async () => {
      const props = getPagedProps();
      const { rerender } = await renderComponent(props);

      onChangePageMock.mockClear();

      rerender(<DataTableWithI18n {...props} expandedDoc={rows[0]} />);

      await waitFor(() => {
        expect(screen.getByTestId('docTable')).toBeVisible();
      });

      expect(onChangePageMock).not.toHaveBeenCalled();
    });

    it('should not page again while the same document stays expanded', async () => {
      const props = { ...getPagedProps(), expandedDoc: rows[2] };
      const { rerender } = await renderComponent(props);

      await waitFor(() => {
        expect(onChangePageMock).toHaveBeenCalledWith(2);
      });

      onChangePageMock.mockClear();

      // A background refetch must not pull the grid from the user's scroll position.
      rerender(<DataTableWithI18n {...props} rows={[...rows]} />);

      await waitFor(() => {
        expect(screen.getByTestId('docTable')).toBeVisible();
      });

      expect(onChangePageMock).not.toHaveBeenCalled();
    });

    it('should not page to an expanded document again after restoring the table state', async () => {
      const expandedDoc = rows[2];
      const props = {
        ...getPagedProps(),
        expandedDoc,
        initialState: {
          pageIndex: 1,
          scrolledToExpandedDocId: expandedDoc.id,
        },
      };

      await renderComponent(props);

      await waitFor(() => {
        expect(screen.getByTestId('docTable')).toBeVisible();
      });

      expect(onChangePageMock).not.toHaveBeenCalled();
    });

    it('should not page when the expanded document is not part of the results', async () => {
      const props = getPagedProps();
      const { rerender } = await renderComponent(props);

      onChangePageMock.mockClear();

      rerender(
        <DataTableWithI18n
          {...props}
          expandedDoc={buildDataTableRecord({ _index: 'i', _id: 'not-in-results' }, dataViewMock)}
        />
      );

      await waitFor(() => {
        expect(screen.getByTestId('docTable')).toBeVisible();
      });

      expect(onChangePageMock).not.toHaveBeenCalled();
    });
  });

  describe('enableInTableSearch', () => {
    it(
      'should render find-button if enableInTableSearch is true and no custom toolbar specified',
      async () => {
        await renderDataTable({ columns: ['bytes'], enableInTableSearch: true });

        expect(screen.getByTestId(BUTTON_TEST_SUBJ)).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should render find-button if enableInTableSearch is true and renderCustomToolbar is provided',
      async () => {
        const renderCustomToolbarMock = jest.fn((props) => {
          return (
            <div data-test-subj="custom-toolbar">
              Custom layout {props.gridProps.inTableSearchButton}
            </div>
          );
        });

        await renderDataTable({
          columns: ['bytes'],
          enableInTableSearch: true,
          renderCustomToolbar: renderCustomToolbarMock,
        });

        expect(screen.getByTestId('custom-toolbar')).toBeVisible();
        expect(screen.getByTestId(BUTTON_TEST_SUBJ)).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should not render find-button if enableInTableSearch is false',
      async () => {
        await renderDataTable({ columns: ['bytes'], enableInTableSearch: false });

        expect(screen.queryByTestId(BUTTON_TEST_SUBJ)).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it.each(['infinite', 'singlePage', 'multiPage'] as const)(
      'navigates search matches using the correct row index in %s mode',
      async (paginationMode) => {
        const scrollToCell = jest.fn();
        const onUpdatePageIndex = jest.fn();
        const searchTerm = '987654';
        const rows = Array.from({ length: 8 }, (_, index) =>
          buildDataTableRecord(
            {
              ...esHitsMock[0],
              _id: `search-${index}`,
              _source: {
                ...esHitsMock[0]._source,
                bytes: index === 1 || index === 6 ? Number(searchTerm) : 0,
              },
            },
            dataViewMock
          )
        );

        await renderComponent({
          ...getProps(),
          rows,
          columns: ['bytes'],
          showTimeCol: false,
          enableInTableSearch: true,
          paginationMode,
          rowsPerPageState: 2,
          rowsPerPageOptions: [2, 10],
          scrollToCell,
          onUpdatePageIndex,
        });

        onUpdatePageIndex.mockClear();
        await userEvent.click(screen.getByTestId(BUTTON_TEST_SUBJ));
        await userEvent.click(screen.getByTestId(INPUT_TEST_SUBJ));
        await userEvent.paste(searchTerm);

        await waitFor(() => {
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('1/2');
          expect(scrollToCell).toHaveBeenLastCalledWith(expect.objectContaining({ rowIndex: 1 }));
        });

        await userEvent.click(screen.getByTestId(BUTTON_NEXT_TEST_SUBJ));

        await waitFor(() => {
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('2/2');
          expect(scrollToCell).toHaveBeenLastCalledWith(
            expect.objectContaining({ rowIndex: paginationMode === 'multiPage' ? 0 : 6 })
          );
        });

        if (paginationMode === 'multiPage') {
          expect(onUpdatePageIndex).toHaveBeenLastCalledWith(3);
        } else {
          expect(onUpdatePageIndex).not.toHaveBeenCalled();
        }

        await userEvent.click(screen.getByTestId(BUTTON_PREV_TEST_SUBJ));

        await waitFor(() => {
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('1/2');
          expect(scrollToCell).toHaveBeenLastCalledWith(expect.objectContaining({ rowIndex: 1 }));
        });

        if (paginationMode === 'multiPage') {
          expect(onUpdatePageIndex).toHaveBeenLastCalledWith(0);
        } else {
          expect(onUpdatePageIndex).not.toHaveBeenCalled();
        }
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should find the search term in the table',
      async () => {
        await renderDataTable({ columns: ['bytes'], enableInTableSearch: true });

        expect(screen.getByTestId(BUTTON_TEST_SUBJ)).toBeVisible();

        await userEvent.click(screen.getByTestId(BUTTON_TEST_SUBJ));

        expect(screen.getByTestId(INPUT_TEST_SUBJ)).toBeVisible();

        const searchTerm = '50';

        const input = screen.getByTestId(INPUT_TEST_SUBJ);
        await userEvent.click(input);
        await userEvent.paste(searchTerm);
        expect(input).toHaveValue(searchTerm);

        await waitFor(() => {
          // 3 results for `bytes` column with value `50`
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('1/3');
        });

        await waitFor(() => {
          const highlights = screen.getAllByText(searchTerm);

          expect(highlights.length).toBeGreaterThan(0);
          expect(
            highlights.every(
              (highlight) =>
                highlight.tagName === 'MARK' && highlight.classList.contains(HIGHLIGHT_CLASS_NAME)
            )
          ).toBe(true);
        });

        await userEvent.click(screen.getByTestId(BUTTON_NEXT_TEST_SUBJ));

        await waitFor(() => {
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('2/3');
        });

        const anotherSearchTerm = 'random';
        await userEvent.clear(input);
        await userEvent.paste(anotherSearchTerm);
        expect(screen.getByTestId(INPUT_TEST_SUBJ)).toHaveValue(anotherSearchTerm);

        await waitFor(() => {
          // no results
          expect(screen.getByTestId(COUNTER_TEST_SUBJ)).toHaveTextContent('0/0');
        });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });

  describe('renderMode', () => {
    it('suppresses sorting, column/display selectors, and keyboard shortcuts in the toolbar', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        sort: [['bytes', 'desc']],
        renderMode: 'print',
        onUpdateDataGridDensity: jest.fn(),
      });

      expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
        showSortSelector: false,
        showColumnSelector: false,
        showKeyboardShortcuts: false,
        showDisplaySelector: undefined,
        showFullScreenSelector: false,
      });
      // the current sort order is still shown, read-only, rather than hidden outright
      expect(getLastEuiDataGridProps().sorting?.columns).toEqual([
        { id: 'bytes', direction: 'desc' },
      ]);
      expect(screen.getByTestId('dataGridHeaderCellSortingIcon-bytes')).toBeInTheDocument();
    });

    it('keeps the full screen selector in non-interactive mode', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'non-interactive',
        showFullScreenButton: true,
      });

      expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
        showFullScreenSelector: true,
      });
    });

    it('hides additional controls in the toolbar', async () => {
      await renderComponent({
        ...getProps(),
        renderMode: 'print',
        externalAdditionalControls: <div data-test-subj="externalControl" />,
      });

      const { toolbarVisibility } = getLastEuiDataGridProps();
      expect(
        typeof toolbarVisibility === 'object' && toolbarVisibility.additionalControls
      ).toBeNull();
      expect(screen.queryByTestId('externalControl')).not.toBeInTheDocument();
    });

    it('disables column resize and column/cell actions', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'print',
      });

      const column = getLastEuiDataGridProps().columns.find((col) => col.id === 'bytes');
      expect(column?.isResizable).toBe(false);
      expect(column?.actions).toBe(false);
      expect(column?.cellActions).toEqual([]);
      expect(screen.queryByTestId('dataGridHeaderCellActionButton-bytes')).not.toBeInTheDocument();
    });

    it('hides the Summary column tooltip', async () => {
      await renderComponent({
        ...getProps(),
        columns: [],
        renderMode: 'print',
      });

      expect(screen.getByText('Summary')).toBeInTheDocument();
      expect(screen.queryByTestId('unifiedDataTable_headerSummaryIcon')).not.toBeInTheDocument();
    });

    it('removes the row selection control column and disables drag-and-drop', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'print',
        canDragAndDropColumns: true,
      });

      expect(getLastEuiDataGridProps().leadingControlColumns).toEqual([]);
      expect(
        (getLastEuiDataGridProps().columnVisibility as { canDragAndDropColumns?: boolean })
          .canDragAndDropColumns
      ).toBe(false);
    });

    it('removes additional leading controls', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'print',
        rowAdditionalLeadingControls: mockRowAdditionalLeadingControls,
      });

      expect(getLastEuiDataGridProps().leadingControlColumns).toEqual([]);
      expect(
        screen.queryByTestId('exampleRowControl-chartBarVerticalStack')
      ).not.toBeInTheDocument();
    });

    it('hides the rows-per-page options while leaving pagination active in non-interactive mode', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'non-interactive',
        rowsPerPageOptions: [5, 10],
      });

      expect(getLastEuiDataGridProps().pagination?.pageSizeOptions).toEqual([]);
    });

    it('removes pagination in print mode', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        renderMode: 'print',
        rowsPerPageOptions: [1, 5],
        rowsPerPageState: 1,
      });

      expect(getLastEuiDataGridProps().pagination).toBeUndefined();
      expect(screen.queryByTestId('pagination-button-1')).not.toBeInTheDocument();
    });

    it('renders the footer in non-interactive mode', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        totalHits: 1000,
        renderMode: 'non-interactive',
      });

      expect(screen.getByTestId('unifiedDataTableFooter')).toBeInTheDocument();
    });

    it('does not render the footer in print mode', async () => {
      await renderComponent({
        ...getProps(),
        columns: ['bytes'],
        totalHits: 1000,
        renderMode: 'print',
      });

      expect(screen.queryByTestId('unifiedDataTableFooter')).not.toBeInTheDocument();
    });

    it(
      'disables in-table search',
      async () => {
        await renderDataTable({
          columns: ['bytes'],
          renderMode: 'print',
          enableInTableSearch: true,
        });

        expect(screen.queryByTestId(BUTTON_TEST_SUBJ)).not.toBeInTheDocument();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it('defaults to interactive mode when renderMode is not set', async () => {
      await renderComponent({ ...getProps(), columns: ['bytes'] });

      expect(getLastEuiDataGridProps().toolbarVisibility).toMatchObject({
        showSortSelector: true,
      });
    });
  });

  describe('Refs', () => {
    it('should expose the EuiDataGrid ref', async () => {
      const ref = React.createRef<EuiDataGridRefProps & RestorableStateProviderApi>();
      render(<UnifiedDataTable {...getProps()} ref={ref} />);

      expect(ref.current?.setFocusedCell).toBeDefined();
    });
  });

  describe('Summary column toggle', () => {
    it(
      'should show the Columns popover toggle as checked and disabled in summary-only mode',
      async () => {
        await renderDataTable({
          columns: [],
          showTimeCol: false,
          renderCustomToolbar,
          showSummaryColumnToggle: true,
        });

        expect(screen.getByTestId('dataGridColumnSelectorButton')).toBeVisible();
        await userEvent.click(screen.getByTestId('dataGridColumnSelectorButton'));
        await waitForEuiPopoverOpen();

        const toggle = screen.getByTestId('columnSelectorShowSummaryColumn');
        expect(toggle).toBeChecked();
        expect(toggle).toBeDisabled();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should append and remove the Summary column via the Columns popover toggle',
      async () => {
        await renderDataTable({
          columns: ['message'],
          showTimeCol: false,
          renderCustomToolbar,
          showSummaryColumnToggle: true,
        });

        expect(screen.getByTestId('dataGridColumnSelectorButton')).toBeVisible();
        await userEvent.click(screen.getByTestId('dataGridColumnSelectorButton'));
        await waitForEuiPopoverOpen();

        const toggle = screen.getByTestId('columnSelectorShowSummaryColumn');
        expect(toggle).not.toBeChecked();

        await userEvent.click(toggle);

        expect(toggle).toBeChecked();
        expect(screen.getByTestId('dataGridHeaderCell-_source')).toBeVisible();

        await userEvent.click(toggle);

        expect(toggle).not.toBeChecked();
        expect(screen.queryByTestId('dataGridHeaderCell-_source')).not.toBeInTheDocument();
        expect(screen.getByTestId('dataGridHeaderCell-message')).toBeVisible();
      },
      EXTENDED_JEST_TIMEOUT
    );

    it(
      'should preserve the time column width when toggling the Summary column',
      async () => {
        await renderDataTable({
          columns: ['message'],
          settings: {
            columns: {
              '@timestamp': { width: 50 },
            },
          },
          renderCustomToolbar,
          showSummaryColumnToggle: true,
        });

        const getTimeColumnHeader = () => screen.getByTestId('dataGridHeaderCell-@timestamp');
        expect(getTimeColumnHeader()).toHaveStyle({ width: '50px' });

        await userEvent.click(screen.getByTestId('dataGridColumnSelectorButton'));
        await waitForEuiPopoverOpen();

        const toggle = screen.getByTestId('columnSelectorShowSummaryColumn');
        await userEvent.click(toggle);
        expect(getTimeColumnHeader()).toHaveStyle({ width: '50px' });

        await userEvent.click(toggle);
        expect(getTimeColumnHeader()).toHaveStyle({ width: '50px' });
      },
      EXTENDED_JEST_TIMEOUT
    );
  });
});
