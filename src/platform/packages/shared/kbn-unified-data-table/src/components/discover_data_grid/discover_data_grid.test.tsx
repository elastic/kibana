/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import '@kbn/code-editor-mock/jest_helper';
import React from 'react';
import { copyToClipboard, type EuiDataGridProps } from '@elastic/eui';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';
import { buildDataTableRecord, getDocId } from '@kbn/discover-utils';
import { buildDataViewMock, deepMockedFields } from '@kbn/discover-utils/src/__mocks__';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { StaticLookupFormat } from '@kbn/field-formats-plugin/common';
import { createAction, type Action } from '@kbn/ui-actions-plugin/public';
import { servicesMock } from '../../../__mocks__/services';
import { DataGridDensity } from '../../constants';
import type { CustomCellRenderer } from '../../types';
import { DataLoadingState, type UnifiedDataTableProps } from '../data_table';
import {
  DataTableWithI18n,
  dataViewMock,
  getDisplayedDocNr,
  getProps,
  getSelectedDocNr,
} from '../test_utils';

jest.mock('@kbn/cell-actions', () => ({
  ...jest.requireActual('@kbn/cell-actions'),
  useDataGridColumnsCellActions: () => [],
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

describe('UnifiedDataTable', () => {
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

    it('applies density and body line height changes to the Discover grid', async () => {
      const props = { ...getRendererProps(), useDiscoverDataGrid: true };
      const { rerender } = render(<DataTableWithI18n {...props} />);
      const grid = await screen.findByTestId('unifiedDataTableDiscoverGrid');
      const cell = await screen.findByRole('gridcell', { name: 'Bergen' });
      const padding = () => getComputedStyle(grid).getPropertyValue('--kbn-data-grid-cell-padding');
      const compactFontSize = getComputedStyle(grid).fontSize;
      expect(padding()).toBe('4px');
      expect(cell).toHaveStyle({ lineHeight: '1.6em' });

      rerender(
        <DataTableWithI18n
          {...props}
          dataGridDensityState={DataGridDensity.NORMAL}
          rowLineHeightOverride="24px"
        />
      );
      expect(padding()).toBe('6px');
      expect(getComputedStyle(grid).fontSize).not.toBe(compactFontSize);
      expect(cell).toHaveStyle({ lineHeight: '24px' });

      rerender(
        <DataTableWithI18n
          {...props}
          dataGridDensityState={DataGridDensity.EXPANDED}
          gridStyleOverride={{ fontSize: 's' }}
        />
      );
      expect(padding()).toBe('8px');
      expect(getComputedStyle(grid).fontSize).toBe(compactFontSize);
      expect(cell).toHaveStyle({ lineHeight: '1.6em' });
    });

    it('shows field types in ES|QL headers when enabled and respects profile overrides', async () => {
      const props = getRendererProps();
      const { rerender } = render(<DataTableWithI18n {...props} useDiscoverDataGrid />);
      const header = await screen.findByRole('columnheader', { name: 'name' });
      expect(header).not.toHaveTextContent('Keyword');

      rerender(<DataTableWithI18n {...props} useDiscoverDataGrid showColumnTokens />);
      expect(await within(header).findByText('Keyword')).toBeVisible();
      expect(await screen.findByText('Number')).toBeVisible();

      rerender(
        <DataTableWithI18n
          {...props}
          useDiscoverDataGrid
          showColumnTokens
          customGridColumnsConfiguration={{
            name: ({ column }) => ({ ...column, display: <strong>City</strong> }),
          }}
        />
      );
      expect(header).toHaveTextContent('City');
      expect(header).not.toHaveTextContent('Keyword');
    });

    it('shows the Summary header tooltip only for interactive table mode', async () => {
      const props = { ...getRendererProps(), columns: ['_source'], useDiscoverDataGrid: true };
      const { rerender } = render(<DataTableWithI18n {...props} />);
      const header = await screen.findByRole('columnheader', { name: /Summary/ });
      const tip = within(header).getByText('Info');
      await userEvent.hover(tip);
      expect(
        await screen.findByText('Shows a quick view of the record using its key:value pairs.')
      ).toBeVisible();
      await userEvent.unhover(tip);

      rerender(<DataTableWithI18n {...props} renderMode="non-interactive" />);
      expect(within(header).queryByText('Info')).not.toBeInTheDocument();
      rerender(<DataTableWithI18n {...props} documentsDisplayModeState="json" />);
      expect(screen.getByRole('columnheader', { name: 'JSON' })).toBeVisible();
      expect(within(header).queryByText('Info')).not.toBeInTheDocument();
    });

    it('uses the time and score headers for a data view', async () => {
      const props = { ...getProps(), columns: ['_score'], useDiscoverDataGrid: true };
      const { rerender } = render(<DataTableWithI18n {...props} />);
      const time = await screen.findByRole('columnheader', { name: /@timestamp/ });
      expect(within(time).getByText('Info')).toBeVisible();
      const score = screen.getByRole('columnheader', { name: /_score/ });
      expect(within(score).getByText('Info')).toBeVisible();
      rerender(<DataTableWithI18n {...props} sort={[['_score', 'desc']]} />);
      expect(within(score).queryByText('Info')).not.toBeInTheDocument();
    });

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

    it.each([
      ['Enter', '{Enter}'],
      ['Space', ' '],
    ])('toggles the focused selection cell with a single press of %s', async (_, key) => {
      render(
        <DataTableWithI18n
          {...getRendererProps()}
          useDiscoverDataGrid
          rowsPerPageState={1}
          rowsPerPageOptions={[1, 3]}
          sort={[['bytes', 'desc']]}
        />
      );
      await userEvent.click(await screen.findByTestId('pagination-button-1'));
      const cell = await screen.findByRole('gridcell', { name: "Select document '2'" });
      const checkbox = within(cell).getByTestId('dscGridSelectDoc-bergen');
      act(() => cell.focus());

      await userEvent.keyboard(key);
      expect(checkbox).toBeChecked();
      expect(cell).toHaveFocus();
      expect(await screen.findByText('Document 2 selected.')).toBeInTheDocument();

      await userEvent.keyboard(key);
      expect(checkbox).not.toBeChecked();
      expect(cell).toHaveFocus();
      expect(await screen.findByText('Document 2 deselected.')).toBeInTheDocument();
    });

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
});
