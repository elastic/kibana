/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DataViewSource } from '@kbn/data-source';
import React from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@elastic/eui/es/test/rtl';
import { copyToClipboard } from '@elastic/eui';
import axe, { type AxeResults } from 'axe-core';
import { KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY } from '@kbn/discover-utils';
import { buildDataViewMock, deepMockedFields } from '@kbn/discover-utils/src/__mocks__';
import { fieldFormatsServiceMock } from '@kbn/field-formats-plugin/public/mocks';
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';
import { buildHitMock, mockUnifiedDocViewerServices } from '../../../__mocks__';
import { setUnifiedDocViewerServices } from '../../../plugin';
import { FieldRow } from '../field_row';
import { type DocViewerTableRestorableState, withRestorableState } from '../table';
import { GRID_COLUMN_FIELD_VALUE, TableGrid, type TableGridProps } from '../table_grid';
import type { TableGridCellContext } from './model';

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: jest.fn(),
}));

setUnifiedDocViewerServices(mockUnifiedDocViewerServices);

const mockDataView = buildDataViewMock({ name: 'data-view-mock', fields: deepMockedFields });
const mockHit = buildHitMock({}, 'index', mockDataView);

const buildFieldRow = (name: string, value: string): FieldRow =>
  new FieldRow({
    name,
    displayNameOverride: name,
    flattenedValue: value,
    hit: mockHit,
    fieldFormats: fieldFormatsServiceMock.createStartContract(),
    isPinned: false,
    dataSource: new DataViewSource(
      buildDataViewMock({ name: 'apm-span-data-view', fields: undefined })
    ),
  });

// A field of the data view, which can be filtered on.
const buildIndexedFieldRow = (name: string, value: string): FieldRow =>
  new FieldRow({
    name,
    flattenedValue: value,
    hit: mockHit,
    fieldFormats: fieldFormatsServiceMock.createStartContract(),
    isPinned: false,
    dataSource: new DataViewSource(mockDataView),
  });

const buildRows = (count: number): FieldRow[] =>
  Array.from({ length: count }, (_, index) => buildFieldRow(`field${index}`, `value${index}`));

const defaultProps: TableGridProps = {
  id: 'test-table',
  containerWidth: 800,
  rows: buildRows(2),
  isEsqlMode: false,
};

const renderGrid = (props: Partial<TableGridProps> = {}) =>
  render(<TableGrid {...defaultProps} {...props} />);

const getMountedFieldRows = () => screen.getAllByRole('row').slice(1);

const RestorableTableGrid = withRestorableState(TableGrid);

const getDetails = () => screen.getByRole('dialog', { name: 'Cell details' });

const getCellActionNames = (cell: HTMLElement) =>
  within(within(cell).getByRole('group', { name: 'Cell actions' }))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));

const expectNoAxeViolations = async (container: HTMLElement) => {
  // The grid's live region updates on a timer after mounting, while axe is still running.
  const { violations }: AxeResults = await act(() =>
    axe.run(container, {
      // JSDOM has no layout or computed colors, so contrast cannot be evaluated.
      rules: { 'color-contrast': { enabled: false } },
    })
  );
  expect(
    violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))
  ).toEqual([]);
};

describe('KbnDataGridAdapter', () => {
  let restoreLayout: () => void;

  const { featureFlags } = mockUnifiedDocViewerServices.core;

  beforeEach(() => {
    restoreLayout = mockDataGridLayout();
    jest
      .mocked(featureFlags.useBooleanValue)
      .mockImplementation((flagName, fallback) =>
        flagName === KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY ? true : fallback
      );
  });

  afterEach(() => {
    restoreLayout();
    jest.mocked(featureFlags.useBooleanValue).mockImplementation((_, fallback) => fallback);
  });

  describe('rendering', () => {
    it('renders the fields and their values as a named grid with Field and Value columns', () => {
      renderGrid();

      const grid = screen.getByRole('grid', { name: 'Field values' });
      expect(
        within(grid)
          .getAllByRole('columnheader')
          .map(({ textContent }) => textContent)
      ).toEqual([expect.stringContaining('Field'), expect.stringContaining('Value')]);
      expect(within(grid).getByRole('rowheader', { name: /field0/ })).toBeVisible();
      expect(within(grid).getByRole('gridcell', { name: 'value0' })).toBeVisible();
      expect(within(grid).getByRole('rowheader', { name: /field1/ })).toBeVisible();
      expect(within(grid).getByRole('gridcell', { name: 'value1' })).toBeVisible();
    });

    it('marks the grid with the product test subject', () => {
      renderGrid();

      expect(screen.getByTestId('UnifiedDocViewerTableGrid')).toBe(
        screen.getByRole('grid', { name: 'Field values' })
      );
    });

    it('renders a custom cell renderer in place of the default cell content', () => {
      renderGrid({ renderCell: ({ row }) => <span>{`Custom ${row.name}`}</span> });

      expect(screen.getAllByText('Custom field0')).toHaveLength(2);
    });
  });

  describe('re-rendering', () => {
    it('does not render the cells again when only the container width changes', () => {
      const renderCell = jest.fn(({ row }: TableGridCellContext<FieldRow>) => row.name);
      const { rerender } = renderGrid({ renderCell });
      renderCell.mockClear();

      rerender(<TableGrid {...defaultProps} renderCell={renderCell} containerWidth={1000} />);

      expect(renderCell).not.toHaveBeenCalled();
    });
  });

  describe('row and column identity', () => {
    it('keeps the logical active cell on the same field when the rows are reordered', async () => {
      const user = userEvent.setup();
      const [field0, field1, field2] = buildRows(3);
      const { rerender } = renderGrid({ rows: [field0, field1, field2] });

      await user.click(screen.getByRole('gridcell', { name: 'value0' }));
      rerender(<TableGrid {...defaultProps} rows={[field1, field2, field0]} />);

      expect(screen.getByRole('gridcell', { name: 'value0' })).toHaveFocus();
      // field0 is now the last row, below field2.
      await user.keyboard('{ArrowUp}');
      expect(screen.getByRole('gridcell', { name: 'value2' })).toHaveFocus();
      await user.keyboard('{ArrowLeft}');
      expect(screen.getByRole('rowheader', { name: /field2/ })).toHaveFocus();
    });
  });

  describe('interactive cell content', () => {
    const renderCellWithLinks: TableGridProps['renderCell'] = ({ row, columnId }) =>
      columnId === GRID_COLUMN_FIELD_VALUE ? (
        <>
          <a href={`https://example.com/${row.name}/docs`}>{`Docs for ${row.name}`}</a>{' '}
          <a href={`https://example.com/${row.name}/source`}>{`Source of ${row.name}`}</a>
        </>
      ) : (
        row.name
      );

    it('moves focus into the links of a cell with F2, keeps Tab inside the cell, and returns to the cell on Escape', async () => {
      const user = userEvent.setup();
      renderGrid({ renderCell: renderCellWithLinks });
      const valueCell = screen.getByRole('gridcell', { name: 'Docs for field0 Source of field0' });
      const docsLink = screen.getByRole('link', { name: 'Docs for field0' });
      const sourceLink = screen.getByRole('link', { name: 'Source of field0' });

      await user.click(valueCell);
      await user.keyboard('{F2}');
      expect(docsLink).toHaveFocus();

      await user.tab();
      expect(sourceLink).toHaveFocus();
      // The cell's actions follow its content.
      await user.tab();
      expect(screen.getByRole('button', { name: 'Copy value' })).toHaveFocus();
      await user.tab();
      expect(screen.getByRole('button', { name: 'Expand cell' })).toHaveFocus();
      await user.tab();
      expect(docsLink).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(valueCell).toHaveFocus();
    });

    it('reaches the links of a cell in its details, opened on Enter, and returns to the cell on Escape', async () => {
      const user = userEvent.setup();
      renderGrid({ renderCell: renderCellWithLinks, renderCellDetails: renderCellWithLinks });
      const valueCell = screen.getByRole('gridcell', { name: 'Docs for field0 Source of field0' });

      await user.click(valueCell);
      await user.keyboard('{Enter}');
      // EUI's Jest build renders the details' focus trap as a plain element, which takes no focus.
      await user.click(getDetails());

      // The details' content comes first, then Close and the cell's actions.
      for (const [role, name] of [
        ['link', 'Docs for field0'],
        ['link', 'Source of field0'],
        ['button', 'Close cell details'],
        ['button', 'Copy value'],
      ] as const) {
        await user.tab();
        expect(within(getDetails()).getByRole(role, { name })).toHaveFocus();
      }

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(valueCell).toHaveFocus();
    });
  });

  describe('virtualization', () => {
    it('mounts a bounded number of rows regardless of the number of fields', () => {
      renderGrid({ rows: buildRows(1000) });

      const grid = screen.getByRole('grid');
      expect(grid).toHaveAttribute('aria-rowcount', '1001');
      expect(getMountedFieldRows().length).toBeGreaterThan(5);
      expect(getMountedFieldRows().length).toBeLessThan(30);
      expect(screen.queryByText('value999')).toBeNull();
    });
  });

  describe('scroll restoration', () => {
    // Every row is as tall as the grid's estimate of the rows it has not measured, so a scroll
    // position maps to a field exactly.
    const ROW_HEIGHT = 34;

    beforeEach(() => {
      restoreLayout();
      restoreLayout = mockDataGridLayout({ rowHeight: ROW_HEIGHT });
    });

    it('starts at the field that was at the top of the view when the table was last shown', () => {
      const rows = buildRows(200);
      let restorableState: Partial<DocViewerTableRestorableState> | undefined;
      const { unmount } = render(
        <RestorableTableGrid
          {...defaultProps}
          rows={rows}
          onInitialStateChange={(state) => {
            restorableState = state;
          }}
        />
      );
      const grid = screen.getByRole('grid');
      act(() => {
        grid.scrollTop = 120 * ROW_HEIGHT + 5;
        grid.dispatchEvent(new Event('scroll'));
      });

      unmount();
      render(<RestorableTableGrid {...defaultProps} rows={rows} initialState={restorableState} />);

      expect(restorableState?.scrollAnchor).toEqual({ rowId: 'field120', offset: 5 });
      expect(screen.getByRole('gridcell', { name: 'value120' })).toBeVisible();
      expect(screen.queryByRole('gridcell', { name: 'value0' })).toBeNull();
    });
  });

  describe('copying', () => {
    it.each([
      { cell: 'field name', role: 'rowheader', name: /field0/, copiedText: 'field0' },
      { cell: 'field value', role: 'gridcell', name: 'value0', copiedText: 'value0' },
    ] as const)(
      'copies the plain-text $cell of the focused cell',
      async ({ role, name, copiedText }) => {
        const user = userEvent.setup();
        renderGrid();
        const cell = screen.getByRole(role, { name });
        await user.click(cell);
        const setData = jest.fn();

        // user-event's copy() dispatches nothing without a text selection.
        fireEvent.copy(cell, { clipboardData: { setData } });

        expect(setData).toHaveBeenCalledWith('text/plain', copiedText);
        await screen.findByText('Cell value copied.');
      }
    );
  });

  describe('cell actions', () => {
    it('offers filtering and copying for an indexed value, and filters with the field and its value', async () => {
      const user = userEvent.setup();
      const filter = jest.fn();
      const row = buildIndexedFieldRow('extension', 'jpg');
      renderGrid({ rows: [row], filter });
      const valueCell = screen.getByRole('gridcell', { name: 'jpg' });

      await user.click(valueCell);
      await user.keyboard('{Enter}');

      expect(getCellActionNames(valueCell)).toEqual([
        'Filter for value',
        'Filter out value',
        'Copy value',
        'Expand cell',
      ]);
      await user.click(within(getDetails()).getByRole('button', { name: 'Filter for value' }));

      expect(filter).toHaveBeenCalledTimes(1);
      expect(filter).toHaveBeenCalledWith(row.dataViewField, 'jpg', '+');
    });

    it('offers filtering for presence and toggling the column for a field name', async () => {
      const user = userEvent.setup();
      const onAddColumn = jest.fn();
      renderGrid({
        rows: [buildIndexedFieldRow('extension', 'jpg')],
        filter: jest.fn(),
        columns: [],
        onAddColumn,
        onRemoveColumn: jest.fn(),
      });
      const fieldCell = screen.getByRole('rowheader', { name: /extension/ });

      await user.click(fieldCell);
      await user.keyboard('{Enter}');

      expect(getCellActionNames(fieldCell)).toEqual([
        'Filter for field present',
        'Toggle column in table',
        'Expand cell',
      ]);

      await user.click(
        within(getDetails()).getByRole('button', { name: 'Toggle column in table' })
      );

      expect(onAddColumn).toHaveBeenCalledWith('extension');
    });

    it('copies the same text with Copy value as with the copy shortcut', async () => {
      const user = userEvent.setup();
      renderGrid({ rows: [buildIndexedFieldRow('extension', 'jpg')] });
      const valueCell = screen.getByRole('gridcell', { name: 'jpg' });
      await user.click(valueCell);
      const setData = jest.fn();

      // user-event's copy() dispatches nothing without a text selection.
      fireEvent.copy(valueCell, { clipboardData: { setData } });
      await user.keyboard('{Enter}');
      await user.click(within(getDetails()).getByRole('button', { name: 'Copy value' }));

      expect(setData).toHaveBeenCalledWith('text/plain', 'jpg');
      expect(jest.mocked(copyToClipboard)).toHaveBeenCalledWith('jpg');
    });

    it('offers only copying for an unindexed value and explains why in its details', async () => {
      const user = userEvent.setup();
      renderGrid({ filter: jest.fn() });
      const valueCell = screen.getByRole('gridcell', { name: 'value0' });

      await user.click(valueCell);
      await user.keyboard('{Enter}');

      expect(getCellActionNames(valueCell)).toEqual(['Copy value', 'Expand cell']);

      const details = getDetails();
      expect(within(details).getByText('value0')).toBeVisible();
      expect(within(details).getByText('Unindexed fields cannot be searched')).toBeVisible();
      expect(within(details).getByRole('button', { name: 'Copy value' })).toBeVisible();
    });
  });

  describe('pin column', () => {
    const getPinCell = (field: string) => {
      const cell = screen
        .getByTestId(`unifiedDocViewer_pinControlButton_${field}`)
        .closest('[role="gridcell"]');
      if (!(cell instanceof HTMLElement)) {
        throw new Error(`Expected the pin cell of ${field}.`);
      }
      return cell;
    };

    it('renders the pin column before the field names, which name their rows', () => {
      renderGrid({ onTogglePinned: jest.fn() });

      expect(
        ['Pin field column', 'Field', 'Value'].map((name) =>
          screen.getByRole('columnheader', { name }).getAttribute('aria-colindex')
        )
      ).toEqual(['1', '2', '3']);
      expect(getPinCell('field0')).toHaveAttribute('aria-colindex', '1');
      expect(screen.getByRole('rowheader', { name: /field0/ })).toHaveAttribute(
        'aria-colindex',
        '2'
      );
    });

    it('renders no pin column without a toggle handler, or when it is hidden', () => {
      const { rerender } = renderGrid();
      expect(screen.queryByRole('columnheader', { name: 'Pin field column' })).toBeNull();

      rerender(<TableGrid {...defaultProps} onTogglePinned={jest.fn()} hidePinColumn />);
      expect(screen.queryByRole('columnheader', { name: 'Pin field column' })).toBeNull();
    });

    it('shows the column name in a tooltip when the pointer rests on the header icon', async () => {
      const user = userEvent.setup();
      renderGrid({ onTogglePinned: jest.fn() });
      const header = screen.getByRole('columnheader', { name: 'Pin field column' });
      const icon = header.querySelector('[data-euiicon-type="info"]');
      if (!(icon instanceof HTMLElement)) {
        throw new Error('Expected the pin column header to show an info icon.');
      }

      // The grid names the header with hidden text, so the icon is decorative and takes no focus.
      expect(icon.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(icon).not.toHaveAttribute('tabindex');
      await user.hover(icon);

      expect(await screen.findByRole('tooltip')).toHaveTextContent('Pin field column');
    });

    it('takes one Tab stop, entered on the first pin cell', async () => {
      const user = userEvent.setup();
      render(
        <>
          <input aria-label="Before the grid" />
          <TableGrid {...defaultProps} onTogglePinned={jest.fn()} />
          <input aria-label="After the grid" />
        </>
      );
      const before = screen.getByRole('textbox', { name: 'Before the grid' });
      const after = screen.getByRole('textbox', { name: 'After the grid' });

      await user.click(before);
      await user.tab();
      expect(getPinCell('field0')).toHaveFocus();
      await user.tab();
      expect(after).toHaveFocus();
      await user.tab({ shift: true });
      expect(getPinCell('field0')).toHaveFocus();
      await user.tab({ shift: true });
      expect(before).toHaveFocus();
    });
  });

  describe('accessibility', () => {
    it('has no axe violations in the default state', async () => {
      const { container } = renderGrid();

      await expectNoAxeViolations(container);
    });

    it('has no axe violations with the pin column', async () => {
      const { container } = renderGrid({ onTogglePinned: jest.fn() });

      await expectNoAxeViolations(container);
    });
  });
});
