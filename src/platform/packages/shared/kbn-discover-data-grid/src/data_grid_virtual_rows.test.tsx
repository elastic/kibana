/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { DataGridProps } from './data_grid';
import { DataGrid } from './data_grid';
import { createDataGridColumnHelper } from './data_grid_column';
import { mockDataGridLayout } from './data_grid_layout_mock';

// Like the layout mock's own suite, this one uses the real virtualizer and focus libraries, so that
// it covers what the grid asks of the virtualizer: the row at the top of the viewport, and the rows
// in view.

interface FieldRow {
  readonly id: string;
}

const ROW_COUNT = 1000;
const VIEWPORT_HEIGHT = 400;
// The package's default estimate of the rows it has not measured.
const ROW_HEIGHT = 34;

const rows: FieldRow[] = Array.from({ length: ROW_COUNT }, (_, index) => ({
  id: `field-${index}`,
}));
const columnHelper = createDataGridColumnHelper<FieldRow>();
const columns = [
  columnHelper.accessor({
    id: 'name',
    header: 'Field',
    getValue: (row) => row.id,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    getValue: (row) => `value of ${row.id}`,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
];

type GridProps = Partial<Omit<DataGridProps<FieldRow>, 'ariaLabel' | 'columns' | 'getRowId'>>;

const FieldGrid = (props: GridProps) => (
  <DataGrid
    ariaLabel="Fields"
    columns={columns}
    rows={rows}
    getRowId={(row) => row.id}
    {...props}
  />
);

const renderGridBetweenButtons = (props: GridProps = {}) => {
  render(
    <>
      <button type="button">Before grid</button>
      <FieldGrid {...props} />
    </>
  );
  return { before: screen.getByRole('button', { name: 'Before grid' }) };
};

const getMountedRowIds = (): string[] =>
  screen
    .getAllByRole('gridcell')
    .filter((cell) => cell.getAttribute('aria-colindex') === '1')
    .map(({ textContent }) => textContent ?? '');

const scrollGrid = (scrollTop: number): void => {
  const grid = screen.getByRole('grid');
  act(() => {
    grid.scrollTop = scrollTop;
    grid.dispatchEvent(new Event('scroll'));
  });
};

// The virtualizer takes scrolling to have stopped once no scroll event has come for a while.
const waitForScrollToStop = (): void => {
  act(() => {
    jest.runOnlyPendingTimers();
  });
};

describe('DataGrid virtual rows', () => {
  let restoreLayout: (() => void) | undefined;

  const mockLayout = (options: Parameters<typeof mockDataGridLayout>[0]): void => {
    restoreLayout = mockDataGridLayout(options);
  };

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    restoreLayout?.();
    restoreLayout = undefined;
    jest.useRealTimers();
  });

  describe('scroll anchor', () => {
    // Every row is as tall as its estimate, so scroll positions map to rows exactly.
    beforeEach(() => {
      mockLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
    });

    it('reports the row at the top of the viewport, and the offset into it once scrolling stops', () => {
      const onScrollAnchorChange = jest.fn();
      render(<FieldGrid onScrollAnchorChange={onScrollAnchorChange} />);

      scrollGrid(40 * ROW_HEIGHT + 7);

      expect(onScrollAnchorChange).toHaveBeenCalledTimes(1);
      expect(onScrollAnchorChange).toHaveBeenLastCalledWith({ rowId: 'field-40', offset: 7 });

      scrollGrid(40 * ROW_HEIGHT + 12);
      waitForScrollToStop();

      expect(onScrollAnchorChange).toHaveBeenCalledTimes(2);
      expect(onScrollAnchorChange).toHaveBeenLastCalledWith({ rowId: 'field-40', offset: 12 });
    });

    it('starts at the row of its initial scroll anchor, without reporting it', () => {
      const onScrollAnchorChange = jest.fn();
      render(
        <FieldGrid
          initialScrollAnchor={{ rowId: 'field-500', offset: 7 }}
          onScrollAnchorChange={onScrollAnchorChange}
          virtualization={{ rows: { overscan: 0 } }}
        />
      );

      expect(getMountedRowIds()[0]).toBe('field-500');
      expect(onScrollAnchorChange).not.toHaveBeenCalled();
    });

    it('starts inside the row of its anchor when the offset into it is more than the estimate', () => {
      restoreLayout?.();
      mockLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: 3 * ROW_HEIGHT });
      const onScrollAnchorChange = jest.fn();

      render(
        <FieldGrid
          initialScrollAnchor={{ rowId: 'field-500', offset: 2 * ROW_HEIGHT }}
          onScrollAnchorChange={onScrollAnchorChange}
        />
      );

      // Measuring the row does not move it: the grid is still at its anchor, so it reports nothing.
      expect(onScrollAnchorChange).not.toHaveBeenCalled();
    });

    it('starts at the top when the row of its initial scroll anchor is not one of its rows', () => {
      render(<FieldGrid initialScrollAnchor={{ rowId: 'removed-field', offset: 7 }} />);

      expect(getMountedRowIds()[0]).toBe('field-0');
    });

    it('reads its initial scroll anchor only when it mounts', () => {
      const { rerender } = render(
        <FieldGrid initialScrollAnchor={{ rowId: 'field-500', offset: 0 }} />
      );

      rerender(<FieldGrid initialScrollAnchor={{ rowId: 'field-800', offset: 0 }} />);

      expect(screen.getByRole('gridcell', { name: 'field-500' })).toBeVisible();
      expect(screen.queryByRole('gridcell', { name: 'field-800' })).toBeNull();
    });
  });

  describe('first entry', () => {
    const setupUser = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    it('focuses the first cell of the first row that starts in view', async () => {
      mockLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
      const user = setupUser();
      const { before } = renderGridBetweenButtons();
      // Row 40 starts 7px above the viewport, so row 41 is the first to start in it.
      scrollGrid(40 * ROW_HEIGHT + 7);

      before.focus();
      await user.tab();

      expect(screen.getByRole('gridcell', { name: 'field-41' })).toHaveFocus();
    });

    it('focuses the row that spans the viewport when no row starts in it', async () => {
      // A row taller than the viewport, as a long value can make it.
      mockLayout({ viewportHeight: 20, rowHeight: ROW_HEIGHT });
      const user = setupUser();
      const { before } = renderGridBetweenButtons();
      scrollGrid(40 * ROW_HEIGHT + 1);

      before.focus();
      await user.tab();

      expect(screen.getByRole('gridcell', { name: 'field-40' })).toHaveFocus();
    });

    it('scrolls back to the first column, without moving the rows, when the grid is scrolled sideways', async () => {
      mockLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
      const user = setupUser();
      const { before } = renderGridBetweenButtons();
      scrollGrid(40 * ROW_HEIGHT);
      const grid = screen.getByRole('grid');
      grid.scrollLeft = 300;

      before.focus();
      await user.tab();

      expect(screen.getByRole('gridcell', { name: 'field-40' })).toHaveFocus();
      expect(grid.scrollLeft).toBe(0);
      expect(grid.scrollTop).toBe(40 * ROW_HEIGHT);
    });
  });

  it('observes the size of its viewport once, for both its columns and its rows', () => {
    mockLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
    const observe = jest.spyOn(ResizeObserver.prototype, 'observe');

    render(<FieldGrid />);

    const grid = screen.getByRole('grid');
    expect(observe.mock.calls.filter(([element]) => element === grid)).toHaveLength(1);
    observe.mockRestore();
  });
});
