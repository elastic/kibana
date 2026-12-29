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
import { copyToClipboard } from '@elastic/eui';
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

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(() => true),
}));

describe('UnifiedDataTable with Discover Data Grid', () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    restoreLayout = mockDataGridLayout();
  });

  afterEach(() => {
    restoreLayout();
    jest.clearAllMocks();
  });

  const rows: DataTableRecord[] = [
    { id: 'bergen', raw: {}, flattened: { name: 'Bergen', bytes: 12640 } },
    { id: 'oslo', raw: {}, flattened: { name: 'Oslo', bytes: 2840 } },
    { id: 'tromso', raw: {}, flattened: { name: 'Tromso', bytes: 73000 } },
  ];

  const renderGrid = (
    overrides: Partial<UnifiedDataTableProps> = {},
    uiActions?: Partial<NonNullable<UnifiedDataTableProps['services']['uiActions']>>
  ) => {
    const defaults = getProps();
    const dataView = buildDataViewMock({ fields: deepMockedFields });
    const defaultFormatter = dataView.getFormatterForField;
    const cityFormatter = new StaticLookupFormat({
      lookupEntries: [{ key: 'Tromso', value: 'Tromsø' }],
    });
    dataView.getFormatterForField = (field) =>
      field?.name === 'name' ? cityFormatter : defaultFormatter(field);
    const props: UnifiedDataTableProps = {
      ...defaults,
      useDiscoverDataGrid: true,
      services: uiActions
        ? { ...defaults.services, uiActions: { ...servicesMock.uiActions, ...uiActions } }
        : defaults.services,
      dataView,
      rows,
      columns: ['name', 'bytes'],
      showTimeCol: false,
      renderDocumentView: 'external',
      dataSource: createMockEsqlSource([
        { name: 'name', type: 'string', esType: 'keyword', source: 'index' },
        { name: 'bytes', type: 'number', esType: 'long', source: 'index' },
      ]),
      ...overrides,
    };
    const { rerender } = render(<DataTableWithI18n {...props} />);
    return {
      props,
      rerender: (changes: Partial<UnifiedDataTableProps>) =>
        rerender(<DataTableWithI18n {...props} {...changes} />),
    };
  };

  const paged = { rowsPerPageState: 1, rowsPerPageOptions: [1, 3] };

  const enterCell = async (name: string | RegExp) => {
    const cell = await screen.findByRole('gridcell', { name });
    await userEvent.click(cell);
    await userEvent.keyboard('{Enter}');
    return within(cell);
  };

  const expectCopy = (cell: HTMLElement, value: string) => {
    const setData = jest.fn();
    fireEvent.copy(cell, { clipboardData: { setData } });
    expect(setData).toHaveBeenCalledWith('text/plain', value);
  };

  it.each([{}, { useDiscoverDataGrid: false }])('keeps EUI for %j', async (props) => {
    render(<DataTableWithI18n {...getProps()} {...props} />);
    expect(await screen.findByTestId('docTable')).toBeVisible();
    expect(screen.queryByTestId('unifiedDataTableDiscoverGrid')).not.toBeInTheDocument();
  });

  it('handles loading, empty and refreshed results', async () => {
    const { rerender } = renderGrid({ rows: [], loadingState: DataLoadingState.loading });
    expect(screen.getByText('Loading results')).toBeVisible();
    rerender({ loadingState: DataLoadingState.loaded });
    expect(screen.getByText('No results found')).toBeVisible();

    rerender({ rows, loadingState: DataLoadingState.loadingMore });
    expect(await screen.findByTestId('unifiedDataTableDiscoverGrid')).toBeVisible();
    expect(screen.getByTestId('discoverDocTable')).toHaveAttribute('data-table-loaded', 'false');
    rerender({ rows, loadingState: DataLoadingState.loaded });
    expect(screen.getByTestId('discoverDocTable')).toHaveAttribute('data-table-loaded', 'true');
    expect(getDisplayedDocNr()).toBe(3);
  });

  it('applies density and line height overrides', async () => {
    renderGrid({ dataGridDensityState: DataGridDensity.NORMAL, rowLineHeightOverride: '24px' });
    const grid = await screen.findByTestId('unifiedDataTableDiscoverGrid');
    expect(getComputedStyle(grid).getPropertyValue('--kbn-data-grid-cell-padding')).toBe('6px');
    expect(screen.getByRole('gridcell', { name: 'Bergen' })).toHaveStyle({ lineHeight: '24px' });
  });

  it('shows field types and honors profile header overrides', async () => {
    const { rerender } = renderGrid({ showColumnTokens: true });
    const header = await screen.findByRole('columnheader', { name: 'name' });
    expect(header).toHaveTextContent('Keyword');
    rerender({
      customGridColumnsConfiguration: {
        name: ({ column }) => ({ ...column, display: <strong>City</strong> }),
      },
    });
    expect(header).toHaveTextContent('City');
    expect(header).not.toHaveTextContent('Keyword');
  });

  it('shows the time and score hints until sorting hides the score hint', async () => {
    const { rerender } = renderGrid({
      dataView: dataViewMock,
      dataSource: undefined,
      showTimeCol: true,
      columns: ['_score'],
    });
    const time = await screen.findByRole('columnheader', { name: /@timestamp/ });
    const score = () => within(screen.getByRole('columnheader', { name: /_score/ }));
    expect(within(time).getByText('Info')).toBeVisible();
    expect(score().getByText('Info')).toBeVisible();
    rerender({ sort: [['_score', 'desc']] });
    expect(score().queryByText('Info')).not.toBeInTheDocument();
  });

  it('only shows Summary help in interactive table mode', async () => {
    const { rerender } = renderGrid({ columns: ['_source'] });
    const header = await screen.findByRole('columnheader', { name: /Summary/ });
    expect(within(header).getByText('Info')).toBeVisible();
    rerender({ renderMode: 'non-interactive' });
    expect(within(header).queryByText('Info')).not.toBeInTheDocument();
    rerender({ documentsDisplayModeState: 'json' });
    expect(header).toHaveAccessibleName('JSON');
    expect(within(header).queryByText('Info')).not.toBeInTheDocument();
  });

  it('filters the raw value and copies the formatted value after sorting and paging', async () => {
    const { props } = renderGrid({ ...paged, sort: [['bytes', 'asc']] });
    await userEvent.click(await screen.findByTestId('pagination-button-2'));
    const cell = await enterCell('Tromsø');
    expect(cell.getByRole('button', { name: 'Filter for' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(props.onFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'name' }),
      'Tromso',
      '+'
    );
    await userEvent.click(cell.getByRole('button', { name: 'Copy value' }));
    expect(copyToClipboard).toHaveBeenCalledWith('Tromsø');
  });

  it('passes the displayed position to custom cells and clears their styles on profile changes', async () => {
    const { rerender } = renderGrid({
      ...paged,
      columns: ['bytes', 'name'],
      sort: [['bytes', 'asc']],
      externalCustomRenderers: {
        name: function City({ setCellProps, row, rowIndex, colIndex }) {
          React.useEffect(() => {
            setCellProps({ className: 'city', 'data-test-subj': 'cityCell' });
          }, [setCellProps]);
          return (
            <span>
              {row.id} at {rowIndex},{colIndex}
            </span>
          );
        },
      },
    });
    await userEvent.click(await screen.findByTestId('pagination-button-1'));
    const custom = await screen.findByTestId('cityCell');
    expect(custom).toHaveTextContent('bergen at 1,3');
    expect(custom).toHaveClass('city');
    expect(custom).toHaveStyle({ height: '100%' });

    rerender({ externalCustomRenderers: { name: ({ row }) => <span>New profile {row.id}</span> } });
    expect(await screen.findByText('New profile bergen')).toBeVisible();
    expect(screen.queryByTestId('cityCell')).not.toBeInTheDocument();
    rerender({ externalCustomRenderers: undefined });
    expect(await screen.findByRole('gridcell', { name: 'Bergen' })).toBeVisible();
  });

  it('renders only the selected top-level object fields in the cell and its details', async () => {
    const row = buildDataTableRecord(
      { _id: '1', _index: 'test', fields: { 'object.value': [100], 'other.value': [42] } },
      dataViewMock
    );

    renderGrid({
      dataView: dataViewMock,
      dataSource: undefined,
      rows: [row],
      columns: ['object'],
      visibleCellActions: 3,
    });

    const cell = await screen.findByRole('gridcell', { name: /object\.value/ });
    expect(cell).toHaveTextContent('100');
    expect(cell).not.toHaveTextContent('other.value');
    await userEvent.click(cell);
    await userEvent.keyboard('{Enter}');
    const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
    expect(details.getByLabelText('Read only JSON view of an elasticsearch document')).toHaveValue(
      JSON.stringify({ 'object.value': [100] }, null, 2)
    );
  });

  it('honors change-point Summary settings that disable expansion and actions', async () => {
    renderGrid({
      columns: ['_source'],
      visibleCellActions: 3,
      externalCustomRenderers: {
        _source: ({ isExpandable }) => <span>Expandable {String(isExpandable)}</span>,
      },
      customGridColumnsConfiguration: {
        _source: ({ column }) => ({ ...column, isExpandable: false, cellActions: [] }),
      },
      rows: [rows[0]],
    });
    const cell = await enterCell('Expandable false');
    expect(cell.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  const messageSource = createMockEsqlSource([
    { name: 'message', type: 'string', esType: 'text', source: 'index' },
  ]);

  it('pretty-prints embedded JSON only in expanded string cells', async () => {
    const message = 'items: [1,2,3]';
    renderGrid({
      columns: ['message'],
      dataSource: messageSource,
      rows: [{ id: 'one', raw: {}, flattened: { message } }],
      visibleCellActions: 3,
    });
    await enterCell(message);
    const details = await screen.findByRole('dialog', { name: 'Cell details' });
    expect(details.textContent).toContain('items:\n[\n  1,\n  2,\n  3\n]');
  });

  it.each([
    ['Filter for', '+'],
    ['Filter out', '-'],
  ])('closes details and restores focus after filtering with %s', async (label, mode) => {
    const { props } = renderGrid({ visibleCellActions: 1 });
    const cell = await screen.findByRole('gridcell', { name: 'Tromsø' });
    await userEvent.click(cell);
    await userEvent.keyboard('{Enter}');
    const details = await screen.findByRole('dialog', { name: 'Cell details' });
    await userEvent.click(within(details).getByRole('button', { name: label }));
    expect(props.onFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'name' }),
      'Tromso',
      mode
    );
    expect(details).not.toBeInTheDocument();
    await waitFor(() => expect(cell).toHaveFocus());
  });

  it('renders the default Summary as formatted fields and keeps copy and details independent', async () => {
    const row = { ...rows[2], raw: rows[2].flattened };

    renderGrid({
      rows: [row],
      columns: ['_source'],
      maxDocFieldsDisplayed: 1,
      visibleCellActions: 3,
      copyValueConverters: { _source: () => 'Copied document' },
    });
    const summary = await screen.findByTestId('discoverCellDescriptionList');
    expect(within(summary).getByText('name')).toBeVisible();
    expect(within(summary).getByText('Tromsø')).toBeVisible();
    expect(summary).not.toHaveTextContent('bytes');

    const cell = screen.getByRole('gridcell', { name: /Tromsø/ });
    await userEvent.click(cell);
    expectCopy(cell, 'Copied document');

    await userEvent.keyboard('{Enter}');
    const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
    expect(details.getByLabelText('Read only JSON view of an elasticsearch document')).toHaveValue(
      JSON.stringify(row.raw, null, 2)
    );
  });

  it('renders custom Summary details and lets the renderer close them and restore focus', async () => {
    renderGrid({
      columns: ['_source'],
      externalCustomRenderers: {
        _source: ({
          row,
          isDetails,
          isExpandable,
          isExpanded,
          closePopover,
          hasPopoverCloseButton,
        }) =>
          isDetails ? (
            <>
              {!hasPopoverCloseButton && <button onClick={closePopover}>Close cell details</button>}
              <button onClick={closePopover}>Filter {row.id}</button>
            </>
          ) : (
            <span>{[row.id, isExpandable, isExpanded].join(' ')}</span>
          ),
      },
    });

    const cell = await screen.findByRole('gridcell', { name: 'bergen true false' });
    await userEvent.click(cell);
    await userEvent.keyboard('{Enter}');
    const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
    expect(cell).toHaveAccessibleName('bergen true true');
    expect(details.getByRole('button', { name: 'Close cell details' })).toBeVisible();
    await userEvent.click(details.getByRole('button', { name: 'Filter bergen' }));
    expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
    await waitFor(() => expect(cell).toHaveFocus());
    expect(cell).toHaveAccessibleName('bergen true false');
  });

  it('renders selected fields in the JSON tree instead of a custom Summary and copies JSON', async () => {
    const renderSummary = jest.fn(() => <span>Custom summary</span>);
    const configureSummary = jest.fn(() => ({ id: '_source', display: 'Custom summary' }));

    renderGrid({
      rows: [rows[0]],
      columns: ['name'],
      documentsDisplayModeState: 'json',
      externalCustomRenderers: { _source: renderSummary },
      customGridColumnsConfiguration: { _source: configureSummary },
    });
    const cell = await screen.findByRole('gridcell', { name: /JSON tree view/ });
    const tree = within(cell).getByRole('tree');
    expect(tree).toHaveTextContent('Bergen');
    expect(tree).not.toHaveTextContent('bytes');
    expect(renderSummary).not.toHaveBeenCalled();
    expect(configureSummary).not.toHaveBeenCalled();

    await userEvent.click(cell);

    expectCopy(cell, JSON.stringify({ name: 'Bergen' }, null, 2));
  });

  it('filters the selected JSON array entry as an ES|QL multi-value field', async () => {
    const { props } = renderGrid({
      rows: [{ id: 'one', raw: {}, flattened: { bytes: [100, 200] } }],
      columns: ['bytes'],
      documentsDisplayModeState: 'json',
      jsonModeSettingsState: { defaultRenderedNodes: 0 },
    });
    const tree = within(await screen.findByRole('tree'));
    await userEvent.click(tree.getByRole('treeitem', { expanded: false }));
    const entry = tree.getByRole('treeitem', { name: /200/ });
    await userEvent.hover(entry);
    await userEvent.click(within(entry).getByRole('button', { name: 'Filter for this bytes' }));
    expect(props.onFilter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'bytes' }),
      [200],
      '+'
    );
  });

  it('limits inline actions and leaves details open after copying', async () => {
    renderGrid({
      visibleCellActions: 1,
      copyValueConverters: { name: ({ row }) => `City ${row.id}` },
    });
    const cell = await enterCell('Tromsø');
    expect(cell.getByRole('button', { name: 'Filter for' })).toBeVisible();
    expect(cell.queryByRole('button', { name: 'Copy value' })).not.toBeInTheDocument();
    const details = within(await screen.findByRole('dialog', { name: 'Cell details' }));
    const copy = details.getByRole('button', { name: 'Copy value' });
    expect(copy).toHaveTextContent(/^Copy value$/);
    await userEvent.click(copy);
    expect(copyToClipboard).toHaveBeenCalledWith('City tromso');
    expect(details.getByText('Tromsø')).toBeVisible();
  });

  const createActionSpy = () => {
    let focus: Element | null;
    const execute = jest.fn().mockImplementation(async () => {
      focus = document.activeElement;
    });
    return { execute, getFocus: () => focus };
  };

  it.each(['message', '_source'])(
    'uses the original message and query for Find similar values in %s',
    async (column) => {
      const { execute: executeTriggerActions, getFocus } = createActionSpy();
      const query = { esql: 'FROM logs-*' };
      renderGrid(
        {
          dataView: dataViewMock,
          dataSource: messageSource,
          visibleCellActions: 1,
          columns: [column],
          rows: [{ id: 'log', raw: {}, flattened: { message: 'connection ended' } }],
          queryContext: { query },
        },
        { hasAction: () => true, executeTriggerActions }
      );
      await enterCell(/connection ended/);
      const details = await screen.findByRole('dialog', { name: 'Cell details' });
      await userEvent.click(within(details).getByRole('button', { name: 'Find similar values' }));
      expect(details).not.toBeInTheDocument();
      expect(getFocus()).toBe(screen.getByRole('gridcell', { name: /connection ended/ }));
      expect(executeTriggerActions).toHaveBeenCalledWith(
        'REVERSE_CATEGORIZE_FIELD_TRIGGER',
        expect.objectContaining({
          field: expect.objectContaining({ name: 'message' }),
          fieldValue: 'connection ended',
          query,
        })
      );
    }
  );

  it('keeps copy available and hides filters only for the ignored document value', async () => {
    renderGrid({ rows: [{ ...rows[0], raw: { _ignored: ['name'] } }, rows[1]] });
    const ignored = await enterCell('Bergen');
    expect(ignored.queryByRole('button', { name: /Filter/ })).not.toBeInTheDocument();
    expect(ignored.getByRole('button', { name: 'Copy value' })).toBeVisible();
    const indexed = await enterCell('Oslo');
    expect(indexed.getByRole('button', { name: 'Filter for' })).toBeVisible();
  });

  it('hides filters for computed fields when requested and keeps copy available', async () => {
    renderGrid({
      hideFilteringOnComputedColumns: true,
      columns: ['name'],
      dataSource: createMockEsqlSource([
        { name: 'name', type: 'string', esType: 'keyword', source: 'esql-result' },
      ]),
    });
    const cell = await enterCell('Bergen');
    expect(cell.queryByRole('button', { name: /Filter/ })).not.toBeInTheDocument();
    expect(cell.getByRole('button', { name: 'Copy value' })).toBeVisible();
  });

  const inspectAction = (execute = jest.fn()) =>
    createAction({
      id: 'inspect',
      type: 'inspect',
      getDisplayName: () => 'Inspect value',
      getIconType: () => 'inspect',
      execute,
    });

  it.each([
    { handling: 'append', visibleCellActions: undefined },
    { handling: 'replace', visibleCellActions: undefined },
    { handling: 'append', visibleCellActions: 3 },
  ] as const)(
    'uses $handling for compatible trigger actions with visibleCellActions=$visibleCellActions',
    async ({ handling, visibleCellActions }) => {
      const { execute, getFocus } = createActionSpy();
      const getTriggerCompatibleActions = jest.fn().mockResolvedValue([inspectAction(execute)]);
      const { props } = renderGrid(
        {
          columns: ['name'],
          cellActionsTriggerId: 'myTrigger',
          cellActionsHandling: handling,
          visibleCellActions,
          cellActionsMetadata: { queryId: 'query-1' },
        },
        { getTriggerCompatibleActions }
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
      if (visibleCellActions !== undefined) {
        expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
        expect(getFocus()).toBe(screen.getByRole('gridcell', { name: 'Tromsø' }));
      }
      expect(execute).toHaveBeenCalledWith({
        trigger: { id: 'myTrigger' },
        metadata,
        data: [{ field: expect.objectContaining({ name: 'name' }), value: 'Tromso' }],
        nodeRef: { current: cell.getByText('Tromsø') },
      });
    }
  );

  it('drops the previous trigger actions while checking compatibility for a new trigger', async () => {
    const pending = Promise.withResolvers<Action[]>();
    const getTriggerCompatibleActions = jest
      .fn()
      .mockResolvedValueOnce([inspectAction()])
      .mockReturnValueOnce(pending.promise);
    const { rerender } = renderGrid(
      { columns: ['name'], cellActionsTriggerId: 'first' },
      { getTriggerCompatibleActions }
    );
    const cell = await enterCell('Bergen');
    expect(await cell.findByRole('button', { name: 'Inspect value' })).toBeVisible();
    rerender({ cellActionsTriggerId: 'second' });
    expect(screen.queryByRole('button', { name: 'Inspect value' })).not.toBeInTheDocument();
    await act(async () => pending.resolve([]));
    const current = await enterCell('Bergen');
    expect(current.getByRole('button', { name: 'Copy value' })).toBeVisible();
    expect(getTriggerCompatibleActions).toHaveBeenCalledTimes(2);
  });

  it.each(['print', 'non-interactive'] as const)(
    'omits cell actions and trigger lookups in %s mode',
    async (renderMode) => {
      const getTriggerCompatibleActions = jest.fn().mockResolvedValue([]);
      renderGrid(
        { renderMode, visibleCellActions: 3, cellActionsTriggerId: 'myTrigger' },
        { getTriggerCompatibleActions }
      );
      const cell = await enterCell('Bergen');
      expect(screen.queryByRole('dialog', { name: 'Cell details' })).not.toBeInTheDocument();
      expect(cell.queryByRole('group', { name: 'Cell actions' })).not.toBeInTheDocument();
      expect(getTriggerCompatibleActions).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('toggles the focused selection cell with a single press of %s', async (_, key) => {
    renderGrid({ ...paged, sort: [['bytes', 'desc']] });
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
    const { props } = renderGrid({
      isPaginationEnabled: false,
      rowsPerPageState: 1,
      sort: [['bytes', 'asc']],
      isInMemorySortEnabled: false,
      initialState: { isFilterActive: true, selectedDocsMap: { bergen: true, oslo: true } },
    });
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
    const { rerender } = renderGrid({ isPaginationEnabled: false, rows: results, setExpandedDoc });
    const bergen = await screen.findByRole('gridcell', { name: 'Bergen' });
    const oslo = screen.getByRole('gridcell', { name: 'Oslo' });
    expect(oslo).toBeVisible();
    expect(bergen).toBeVisible();
    expect(oslo).toAppearBefore(bergen);
    expect(screen.getByTestId('unifiedDataTableDiscoverGrid')).toBeVisible();
    await userEvent.click(bergen);

    rerender({ sort: [['name', 'asc']] });
    const firstCity = screen.getByRole('gridcell', { name: 'Bergen' });
    expect(firstCity).toAppearBefore(screen.getByRole('gridcell', { name: 'Oslo' }));
    expect(firstCity).toHaveFocus();

    expectCopy(firstCity, 'Bergen');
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
    const { props, rerender } = renderGrid({
      ...paged,
      copyValueConverters: { name: ({ row }) => `City ${row.id}` },
      sort: [['bytes', 'asc']],
    });
    expect(await screen.findByRole('grid', { name: 'Documents' })).toBe(
      screen.getByTestId('unifiedDataTableDiscoverGrid')
    );
    expect(screen.queryByTestId('docTable')).not.toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: 'Oslo' })).toBeVisible();
    expect(screen.queryByText('Bergen')).not.toBeInTheDocument();

    const sort: UnifiedDataTableProps['sort'] = [['bytes', 'desc']];
    rerender({ sort });
    expect(screen.getByRole('gridcell', { name: 'Tromsø' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'View details for document 1' }));
    expect(props.setExpandedDoc).toHaveBeenCalledWith(rows[2]);

    await userEvent.click(screen.getByTestId('pagination-button-1'));
    const city = screen.getByRole('gridcell', { name: 'Bergen' });
    await userEvent.click(city);

    expectCopy(city, 'City bergen');
    expect(getDisplayedDocNr()).toBe(3);
    await userEvent.click(screen.getByRole('checkbox', { name: "Select document '2'" }));

    rerender({ sort, useDiscoverDataGrid: false });
    expect(screen.getByTestId('docTable')).toBeVisible();
    expect(screen.queryByTestId('unifiedDataTableDiscoverGrid')).not.toBeInTheDocument();
    expect(await screen.findByText('Bergen')).toBeVisible();
    expect(screen.getByTestId('dscGridSelectDoc-bergen')).toBeChecked();
    expect(getSelectedDocNr()).toBe(1);
  });
});
