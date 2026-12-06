/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { DataGridProps } from './data_grid';
import { DataGrid } from './data_grid';
import type { DataGridColumnSizing } from './data_grid_column';
import { createDataGridColumnHelper } from './data_grid_column';
import { mockDataGridLayout } from './data_grid_layout_mock';

// Like the layout mock's own suite, this one uses the real virtualizer and focus libraries.

interface FieldRow {
  readonly id: string;
  readonly value: string;
}

const GRID_WIDTH = 800;

const rows: FieldRow[] = Array.from({ length: 20 }, (_, index) => ({
  id: `field-${index}`,
  value: `value-${index}`,
}));
const columnHelper = createDataGridColumnHelper<FieldRow>();
const createColumns = (
  nameSizing: DataGridColumnSizing = { minWidth: 150, maxWidth: 350, grow: 3 }
) => [
  columnHelper.accessor({
    id: 'name',
    header: 'Field',
    sizing: nameSizing,
    getValue: (row) => row.id,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    sizing: { minWidth: 100, grow: 7 },
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
];
const defaultColumns = createColumns();

type GridProps = Partial<Omit<DataGridProps<FieldRow>, 'rows' | 'getRowId' | 'ariaLabel'>>;

const FieldGrid = ({ columns = defaultColumns, ...props }: GridProps) => (
  <DataGrid
    ariaLabel="Fields"
    columns={columns}
    rows={rows}
    getRowId={(row) => row.id}
    {...props}
  />
);

const renderGrid = (props: GridProps = {}) => render(<FieldGrid {...props} />);

// The header row and every body row take their tracks from these properties of the grid element.
const getColumnLayout = () => {
  const { style } = screen.getByRole('grid');
  return {
    columns: style.getPropertyValue('--kbn-data-grid-columns'),
    inlineSize: style.getPropertyValue('--kbn-data-grid-inline-size'),
  };
};

const getResizeHandle = (columnId: string): HTMLElement => {
  const handle = screen
    .getByRole('grid')
    .querySelector<HTMLElement>(`[data-resize-handle="${columnId}"]`);
  if (!handle) {
    throw new Error(`Expected a resize handle for column "${columnId}".`);
  }
  return handle;
};

const dragHandle = async (
  user: ReturnType<typeof userEvent.setup>,
  handle: HTMLElement,
  fromX: number,
  toX: number,
  { release = true }: { release?: boolean } = {}
) => {
  await user.pointer([
    { keys: '[MouseLeft>]', target: handle, coords: { clientX: fromX } },
    { target: handle, coords: { clientX: toX } },
  ]);
  if (release) {
    await user.pointer({ keys: '[/MouseLeft]', target: handle, coords: { clientX: toX } });
  }
};

// user-event's mouse is pointer 1.
const MOUSE_POINTER_ID = 1;

// user-event can neither cancel a pointer nor release its capture, and JSDOM has no PointerEvent.
const dispatchPointerEvent = (
  handle: HTMLElement,
  type: 'pointercancel' | 'lostpointercapture',
  pointerId: number
) => handle.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true }), { pointerId }));

describe('DataGrid column layout', () => {
  let restoreLayout: () => void;

  beforeAll(() => {
    // JSDOM has no pointer capture, which keeps a drag's events on its handle in browsers.
    Object.defineProperty(Element.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => undefined,
    });
  });

  afterAll(() => {
    Reflect.deleteProperty(Element.prototype, 'setPointerCapture');
  });

  beforeEach(() => {
    restoreLayout = mockDataGridLayout({ width: GRID_WIDTH });
  });

  afterEach(() => {
    restoreLayout();
  });

  it('shares the grid width between columns by their growth weights and bounds', () => {
    renderGrid();

    expect(getColumnLayout()).toEqual({ columns: '240px 560px', inlineSize: '800px' });
  });

  describe('pointer resizing', () => {
    it('previews a drag while the pointer moves, and keeps the width once it ends', async () => {
      const user = userEvent.setup();
      const { rerender } = renderGrid();

      await dragHandle(user, getResizeHandle('name'), 240, 300, { release: false });
      expect(getColumnLayout().columns).toBe('300px 500px');

      await user.pointer({ keys: '[/MouseLeft]', target: getResizeHandle('name') });
      // New column definitions with the same IDs lay the grid out again from the kept widths.
      rerender(<FieldGrid columns={createColumns()} />);
      expect(getColumnLayout().columns).toBe('300px 500px');
    });

    it('lets a drag leave the computed bounds, down to the resize minimum', async () => {
      const user = userEvent.setup();
      renderGrid();

      await dragHandle(user, getResizeHandle('name'), 240, 440);
      expect(getColumnLayout().columns).toBe('440px 360px');

      await dragHandle(user, getResizeHandle('name'), 440, 0);
      expect(getColumnLayout().columns).toBe('40px 760px');
    });

    it('keeps the widths of earlier drags, and shares the rest with the columns not resized', async () => {
      const user = userEvent.setup();
      renderGrid();

      await dragHandle(user, getResizeHandle('value'), 800, 740);
      // The field column, which was not resized, takes the space the value column left.
      expect(getColumnLayout().columns).toBe('300px 500px');

      await dragHandle(user, getResizeHandle('name'), 300, 330);
      expect(getColumnLayout().columns).toBe('330px 500px');
    });

    it('restores the kept widths when the gesture is cancelled', async () => {
      const user = userEvent.setup();
      const { rerender } = renderGrid();

      await dragHandle(user, getResizeHandle('name'), 240, 300, { release: false });
      dispatchPointerEvent(getResizeHandle('name'), 'pointercancel', MOUSE_POINTER_ID);
      expect(getColumnLayout().columns).toBe('240px 560px');

      rerender(<FieldGrid columns={createColumns()} />);
      expect(getColumnLayout().columns).toBe('240px 560px');
    });

    it('hands a drag over to a newer pointer, which the earlier pointer can then not end', async () => {
      const user = userEvent.setup();
      renderGrid();

      await dragHandle(user, getResizeHandle('name'), 240, 300, { release: false });
      // A finger on the other handle takes the drag over, and the field column's preview is dropped.
      await user.pointer({
        keys: '[TouchA>]',
        target: getResizeHandle('value'),
        coords: { clientX: 800 },
      });
      expect(getColumnLayout().columns).toBe('240px 560px');

      await user.pointer({ keys: '[/MouseLeft]', target: getResizeHandle('name') });
      dispatchPointerEvent(getResizeHandle('name'), 'lostpointercapture', MOUSE_POINTER_ID);
      expect(getColumnLayout().columns).toBe('240px 560px');

      await user.pointer({
        pointerName: 'TouchA',
        target: getResizeHandle('value'),
        coords: { clientX: 700 },
      });
      expect(getColumnLayout().columns).toBe('340px 460px');

      await user.pointer({ keys: '[/TouchA]', target: getResizeHandle('value') });
      expect(getColumnLayout().columns).toBe('340px 460px');
    });

    it('reverses the drag direction in a right-to-left layout', async () => {
      const user = userEvent.setup();
      // Browsers inherit the direction from an ancestor; JSDOM does not, so the grid sets its own.
      render(<FieldGrid css={{ direction: 'rtl' }} />);

      await dragHandle(user, getResizeHandle('name'), 560, 500);

      expect(getColumnLayout().columns).toBe('300px 500px');
    });

    it('keeps DOM focus and the active cell on the focused cell', async () => {
      const user = userEvent.setup();
      renderGrid();
      const cell = screen.getByRole('gridcell', { name: 'value-1' });
      await user.click(cell);
      expect(cell).toHaveFocus();

      await dragHandle(user, getResizeHandle('name'), 240, 300);

      expect(cell).toHaveFocus();
      expect(cell).toHaveAttribute('tabindex', '0');
    });

    it('renders handles that are neither focusable nor exposed to assistive technology', () => {
      renderGrid();

      const handle = getResizeHandle('name');
      expect(handle).not.toHaveAttribute('tabindex');
      expect(handle).not.toHaveAttribute('role');
      expect(handle).toBeEmptyDOMElement();
      expect(screen.queryByRole('separator')).toBeNull();
    });

    it.each<{ description: string; props: GridProps; handles: string[] }>([
      { description: 'every resizable column', props: {}, handles: ['name', 'value'] },
      {
        description: 'no column that is not resizable',
        props: { columns: createColumns({ minWidth: 150, grow: 3, resizable: false }) },
        handles: ['value'],
      },
      {
        description: 'no column while the header is hidden',
        props: { appearance: { header: 'hidden' } },
        handles: [],
      },
    ])('renders a handle for $description', ({ props, handles }) => {
      renderGrid(props);

      const rendered = [...screen.getByRole('grid').querySelectorAll('[data-resize-handle]')];
      expect(rendered.map((handle) => handle.getAttribute('data-resize-handle'))).toEqual(handles);
    });
  });

  it('keeps the column headers, row count and row indexes of a hidden header', () => {
    const { unmount } = renderGrid();
    const getStructure = () => ({
      headers: screen.getAllByRole('columnheader').map((header) => header.textContent),
      rowCount: screen.getByRole('grid').getAttribute('aria-rowcount'),
      rowIndexes: screen.getAllByRole('row').map((row) => row.getAttribute('aria-rowindex')),
    });
    const visible = getStructure();
    unmount();

    renderGrid({ appearance: { header: 'hidden' } });

    expect(getStructure()).toEqual(visible);
  });
});
