/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe, { type AxeResults } from 'axe-core';

import { DataGrid } from './data_grid';
import type { DataGridAppearance } from './data_grid';
import type {
  DataGridCellAction,
  DataGridCellContext,
  DataGridCellRenderContext,
  DataGridColumn,
} from './data_grid_column';
import { createDataGridColumnHelper } from './data_grid_column';
import { mockDataGridLayout } from './data_grid_layout_mock';
import {
  ROOM_ABOVE_ATTRIBUTE,
  ROWS_OVER_HEADER_ATTRIBUTE,
} from './use_data_grid_first_row_tab_room';

// Like the layout mock suite, this suite uses the real virtualizer and focus libraries. EUI's Jest
// build renders the focus trap that EuiPopover imports as a plain element, so test against its
// browser implementation, which locks focus inside the details.
jest.mock('@elastic/eui/test-env/components/focus_trap', () =>
  jest.requireActual('@elastic/eui/lib/components/focus_trap')
);

interface FieldRow {
  readonly id: string;
  readonly field: string;
  readonly value: string;
}

type ValueContext = DataGridCellContext<FieldRow, string>;
type RenderContext = DataGridCellRenderContext<FieldRow, string>;

const VIEWPORT_HEIGHT = 340;
const ROW_HEIGHT = 34;
const ENTER_HINT = "Press the Enter key to interact with this cell's contents.";
const EXPAND_HINT = 'Press the Enter key to expand this cell.';

const buildRows = (count: number): FieldRow[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    field: `field_${index}`,
    value: `value_${index}`,
  }));

const columnHelper = createDataGridColumnHelper<FieldRow>();
const fieldColumn = columnHelper.accessor({
  id: 'field',
  header: 'Field',
  getValue: (row) => row.field,
  getTextValue: ({ value }) => value,
  renderCell: ({ value }) => value,
});

interface ValueColumnOptions {
  readonly getActions?: (context: ValueContext) => readonly DataGridCellAction[];
  readonly visibleActions?: number;
  readonly renderDetails?: (context: RenderContext) => React.ReactNode;
  readonly renderCell?: (context: RenderContext) => React.ReactNode;
}

const createColumns = ({
  getActions,
  visibleActions,
  renderDetails,
  renderCell = ({ value }) => value,
}: ValueColumnOptions): Array<DataGridColumn<FieldRow>> => [
  fieldColumn,
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell,
    getActions,
    visibleActions,
    renderDetails,
  }),
];

const executedActions: string[] = [];
const createValueActions = ({ rowId }: ValueContext): DataGridCellAction[] => [
  {
    id: 'filter-for',
    label: 'Filter for value',
    icon: 'plusCircle',
    onExecute: () => executedActions.push(`filter-for ${rowId}`),
  },
  {
    id: 'filter-out',
    label: 'Filter out value',
    icon: 'minusCircle',
    onExecute: () => executedActions.push(`filter-out ${rowId}`),
  },
  {
    id: 'copy',
    label: 'Copy value',
    icon: 'copy',
    onExecute: () => executedActions.push(`copy ${rowId}`),
  },
];
const renderValueDetails = ({ value }: ValueContext) => <p>{`All of ${value}`}</p>;

const columnsWithActionsAndDetails = createColumns({
  getActions: createValueActions,
  renderDetails: renderValueDetails,
});
// Enter moves into the cell only in a column without details.
const columnsWithActions = createColumns({ getActions: createValueActions });

interface TestGridProps {
  readonly columns?: ReadonlyArray<DataGridColumn<FieldRow>>;
  readonly rows?: readonly FieldRow[];
  readonly appearance?: DataGridAppearance;
  readonly onHostKeyDown?: (key: string) => void;
}

// The host stands in for a container such as the Doc Viewer flyout, which handles keys that
// bubble out of the grid through the React tree.
const TestGrid = ({
  columns = columnsWithActionsAndDetails,
  rows = buildRows(1000),
  appearance,
  onHostKeyDown = () => undefined,
}: TestGridProps) => (
  <div role="presentation" onKeyDown={({ key }) => onHostKeyDown(key)}>
    <button type="button">Outside the grid</button>
    <DataGrid
      ariaLabel="Fields"
      columns={columns}
      rows={rows}
      getRowId={({ id }) => id}
      appearance={appearance}
    />
  </div>
);

const renderGrid = (props: TestGridProps = {}) => {
  const user = userEvent.setup();
  const result = render(<TestGrid {...props} />);
  return { user, ...result };
};

const getValueCell = (rowIndex: number) =>
  screen.getByRole('gridcell', { name: `value_${rowIndex}` });
const getTab = (cell: HTMLElement) => within(cell).getByRole('group', { name: 'Cell actions' });
const queryTab = (cell: HTMLElement) => within(cell).queryByRole('group', { name: 'Cell actions' });
const getTabActionNames = (cell: HTMLElement) =>
  within(getTab(cell))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));
const getDetails = () => screen.getByRole('dialog', { name: 'Cell details' });
// Holds the details' content and scrolls it. Focus starts on it, so that keys scroll it.
const getDetailsBody = () => within(getDetails()).getByTestId('discoverDataGridCellDetailsBody');

const enterCell = async (user: ReturnType<typeof userEvent.setup>, cell: HTMLElement) => {
  await user.click(cell);
  await user.keyboard('{Enter}');
};

const openDetailsWithKeyboard = async (
  user: ReturnType<typeof userEvent.setup>,
  cell: HTMLElement
) => {
  await enterCell(user, cell);
  await waitFor(() => expect(getDetailsBody()).toHaveFocus());
};

describe('DataGrid cell actions and details', () => {
  let restoreLayout: () => void;

  beforeEach(() => {
    executedActions.length = 0;
    restoreLayout = mockDataGridLayout({ viewportHeight: VIEWPORT_HEIGHT, rowHeight: ROW_HEIGHT });
  });

  afterEach(() => {
    restoreLayout();
  });

  describe('actions', () => {
    it('looks up actions only for the hovered cell, and shows its tab of every action and Expand cell until the pointer leaves', async () => {
      const getActions = jest.fn(createValueActions);
      const { user } = renderGrid({
        columns: createColumns({ getActions, renderDetails: renderValueDetails }),
      });
      expect(getActions).not.toHaveBeenCalled();

      const cell = getValueCell(3);
      await user.hover(cell);

      expect(new Set(getActions.mock.calls.map(([{ rowId }]) => rowId))).toEqual(
        new Set(['row-3'])
      );
      expect(getTab(cell)).toBeVisible();
      expect(getTabActionNames(cell)).toEqual([
        'Filter for value',
        'Filter out value',
        'Copy value',
        'Expand cell',
      ]);

      await user.unhover(cell);

      expect(queryTab(cell)).toBeNull();
    });

    it('shows the tab on the focused cell, and Enter in a column without details focuses its first action', async () => {
      const { user } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);

      await user.click(cell);
      await user.unhover(cell);
      expect(getTab(cell)).toBeVisible();

      await user.keyboard('{Enter}');

      expect(within(cell).getByRole('button', { name: 'Filter for value' })).toHaveFocus();
    });

    it('moves into the focusable content before the actions on Enter, and wraps Tab and Shift+Tab', async () => {
      const { user } = renderGrid({
        columns: createColumns({
          getActions: createValueActions,
          renderCell: ({ value }) => <a href={`https://example.com/${value}`}>{value}</a>,
        }),
      });
      const cell = getValueCell(0);
      const tabOrder = ['Filter for value', 'Filter out value', 'Copy value'].map(
        (name) => () => within(cell).getByRole('button', { name })
      );

      await enterCell(user, cell);
      expect(within(cell).getByRole('link', { name: 'value_0' })).toHaveFocus();
      for (const getButton of tabOrder) {
        await user.tab();
        expect(getButton()).toHaveFocus();
      }
      await user.tab();
      expect(within(cell).getByRole('link', { name: 'value_0' })).toHaveFocus();
      await user.tab({ shift: true });
      expect(within(cell).getByRole('button', { name: 'Copy value' })).toHaveFocus();
    });

    it('moves into the content alone with F2 in a column with details, where Tab skips the tab, and returns to the cell with F2', async () => {
      const { user } = renderGrid({
        columns: createColumns({
          getActions: createValueActions,
          renderDetails: renderValueDetails,
          renderCell: ({ value }) => <a href={`https://example.com/${value}`}>{value}</a>,
        }),
      });
      const cell = getValueCell(0);
      const link = within(cell).getByRole('link', { name: 'value_0' });

      await user.click(cell);
      await user.keyboard('{F2}');
      expect(link).toHaveFocus();
      // The details hold every action, so Tab wraps within the content, past the tab's buttons.
      await user.tab();
      expect(link).toHaveFocus();
      expect(getTabActionNames(cell)).toEqual([
        'Filter for value',
        'Filter out value',
        'Copy value',
        'Expand cell',
      ]);

      await user.keyboard('{F2}');

      expect(cell).toHaveFocus();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('keeps focus on a cell without focusable content on F2 in a column with details', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);

      await user.click(cell);
      await user.keyboard('{F2}');

      expect(cell).toHaveFocus();
      expect(getTab(cell)).toBeVisible();
    });

    it('returns to the cell on Escape, which keeps showing its tab', async () => {
      const { user } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);
      await enterCell(user, cell);

      await user.keyboard('{Escape}');

      expect(cell).toHaveFocus();
      expect(getTab(cell)).toBeVisible();
    });

    it('runs an action on Enter and keeps focus on it', async () => {
      const { user } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(2);
      await enterCell(user, cell);

      await user.keyboard('{Enter}');

      expect(executedActions).toEqual(['filter-for row-2']);
      expect(within(cell).getByRole('button', { name: 'Filter for value' })).toHaveFocus();
    });

    it('keeps focus on an action whose label and icon change', async () => {
      const { user, rerender } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);
      await enterCell(user, cell);

      rerender(
        <TestGrid
          columns={createColumns({
            getActions: (context) =>
              createValueActions(context).map((action) =>
                action.id === 'filter-for'
                  ? { ...action, label: 'Filter for this value', icon: 'plus' }
                  : action
              ),
          })}
        />
      );

      expect(within(cell).getByRole('button', { name: 'Filter for this value' })).toHaveFocus();
    });

    it('returns focus to the cell when the focused action disappears', async () => {
      const { user, rerender } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);
      await enterCell(user, cell);

      rerender(
        <TestGrid
          columns={createColumns({
            getActions: (context) =>
              createValueActions(context).filter(({ id }) => id !== 'filter-for'),
          })}
        />
      );

      await waitFor(() => expect(cell).toHaveFocus());
    });

    it('returns focus to the cell when the last action disappears in a column without details', async () => {
      const { user, rerender } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);
      await enterCell(user, cell);

      rerender(<TestGrid columns={createColumns({ getActions: () => [] })} />);

      await waitFor(() => expect(cell).toHaveFocus());
      expect(within(cell).queryByRole('group', { name: 'Cell actions' })).toBeNull();
    });

    it('runs an action on a click, keeps the tab, and returns focus to the cell', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(1);
      // user-event sets no related target on mouse events, so the pointer seems to leave the cell on
      // its way to the tab. Focus keeps the tab shown meanwhile.
      await user.click(cell);

      await user.click(within(getTab(cell)).getByRole('button', { name: 'Filter out value' }));

      expect(executedActions).toEqual(['filter-out row-1']);
      await waitFor(() => expect(cell).toHaveFocus());
      expect(getTab(cell)).toBeVisible();
    });

    it('names the active cell from its content only, with its tab shown', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);

      await user.click(cell);

      expect(getTab(cell)).toBeVisible();
      expect(cell).toHaveFocus();
      expect(cell).toHaveAccessibleName('value_0');
    });

    it('keeps the tab while the details are open and after they close, without showing it again', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);
      await user.click(cell);
      const tab = getTab(cell);

      await user.keyboard('{Enter}');
      await waitFor(() => expect(getDetailsBody()).toHaveFocus());
      expect(getTab(cell)).toBe(tab);

      await user.keyboard('{Escape}');
      expect(cell).toHaveFocus();
      expect(getTab(cell)).toBe(tab);
    });

    it('lends a grid without a visible header room above its first row while it shows all its rows, where that row shows its tab', () => {
      const { rerender } = renderGrid({ appearance: { header: 'hidden' }, rows: buildRows(3) });
      const grid = screen.getByRole('grid');
      expect(grid).toHaveAttribute(ROOM_ABOVE_ATTRIBUTE);
      expect(grid).toHaveStyleRule('padding-block-start', '21px', {
        target: `[${ROOM_ABOVE_ATTRIBUTE}]`,
      });
      // The tab shows over the border of a container that draws it over its content.
      expect(grid).toHaveStyleRule('z-index', '1', { target: `[${ROOM_ABOVE_ATTRIBUTE}]` });

      // The grid now scrolls its rows, which would show in the room, so it takes the room back.
      rerender(<TestGrid appearance={{ header: 'hidden' }} rows={buildRows(30)} />);
      expect(grid).not.toHaveAttribute(ROOM_ABOVE_ATTRIBUTE);

      // A visible header gives the first row's tab room of its own.
      rerender(<TestGrid rows={buildRows(3)} />);
      expect(grid).not.toHaveAttribute(ROOM_ABOVE_ATTRIBUTE);
    });

    it('raises the rows over the header while the grid is scrolled to the very top, where the first row shows its tab', async () => {
      renderGrid();
      const grid = screen.getByRole('grid');
      expect(grid).toHaveAttribute(ROWS_OVER_HEADER_ATTRIBUTE);

      // user-event cannot scroll.
      act(() => {
        grid.scrollTop = ROW_HEIGHT;
        fireEvent.scroll(grid);
      });
      expect(grid).not.toHaveAttribute(ROWS_OVER_HEADER_ATTRIBUTE);

      act(() => {
        grid.scrollTop = 0;
        fireEvent.scroll(grid);
      });
      // The rows rise again once the scroll ends.
      await waitFor(() => expect(grid).toHaveAttribute(ROWS_OVER_HEADER_ATTRIBUTE));
    });

    it('leaves room above a cell for its tab when focus scrolls the cell into view', () => {
      renderGrid();
      expect(screen.getAllByRole('gridcell')[0]).toHaveStyleRule(
        'scroll-margin-block-start',
        '21px'
      );
    });

    it('shows the first actions of a column that limits them in the tab, and every action in the details', async () => {
      const { user } = renderGrid({
        columns: createColumns({
          getActions: createValueActions,
          visibleActions: 2,
          renderDetails: renderValueDetails,
        }),
      });
      const cell = getValueCell(0);

      await openDetailsWithKeyboard(user, cell);

      expect(getTabActionNames(cell)).toEqual([
        'Filter for value',
        'Filter out value',
        'Expand cell',
      ]);
      expect(
        within(getDetails())
          .getAllByRole('button')
          .map((button) => button.textContent || button.getAttribute('aria-label'))
      ).toEqual(['Close cell details', 'Filter for value', 'Filter out value', 'Copy value']);
    });

    it('shows every action in the tab of a column without details, whatever its limit', async () => {
      const { user } = renderGrid({
        columns: createColumns({ getActions: createValueActions, visibleActions: 1 }),
      });
      const cell = getValueCell(0);

      await user.hover(cell);

      expect(getTabActionNames(cell)).toEqual([
        'Filter for value',
        'Filter out value',
        'Copy value',
      ]);
    });

    it('describes how to enter a cell with actions', async () => {
      const { user } = renderGrid({ columns: columnsWithActions });
      const cell = getValueCell(0);

      await user.click(cell);

      expect(cell).toHaveAccessibleDescription(ENTER_HINT);
    });

    it('describes how to expand a cell in a column with details', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);

      await user.click(cell);

      expect(cell).toHaveAccessibleDescription(EXPAND_HINT);
    });

    it('shows neither a tab nor the Enter description when a cell has no actions and its column no details', async () => {
      const getActions = jest.fn(() => []);
      const { user } = renderGrid({ columns: createColumns({ getActions }) });
      const cell = getValueCell(0);

      await user.click(cell);
      await user.keyboard('{Enter}');

      expect(getActions).toHaveBeenCalled();
      expect(queryTab(cell)).toBeNull();
      expect(cell).toHaveAccessibleDescription('');
      expect(cell).toHaveFocus();
    });

    it('offers Expand cell alone in a column with details and no actions', async () => {
      const { user } = renderGrid({
        columns: createColumns({ renderDetails: renderValueDetails }),
      });
      const cell = getValueCell(0);

      await user.hover(cell);

      expect(getTabActionNames(cell)).toEqual(['Expand cell']);
    });
  });

  describe('details', () => {
    it('lets renderers close their own details and returns focus to the cell', async () => {
      const renderCell = jest.fn(({ value, isExpanded }: RenderContext) =>
        isExpanded ? `${value} expanded` : value
      );
      const { user } = renderGrid({
        columns: createColumns({
          renderCell,
          renderDetails: ({ isExpanded, closePopover }) =>
            isExpanded && (
              <button data-grid-details-close onClick={closePopover}>
                Done
              </button>
            ),
        }),
      });
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);
      expect(cell).toHaveAccessibleName('value_0 expanded');
      const done = within(getDetails()).getByRole('button', { name: 'Done' });
      // JSDOM cannot evaluate :has(), so check the rule on the renderer's wrapper.
      expect(done.parentElement).toHaveStyleRule('display', 'none', {
        target: ':has([data-grid-details-close])+*',
      });

      const other = renderCell.mock.calls.find(([context]) => context.displayIndex === 1);
      expect(other?.[0].isExpanded).toBe(false);
      act(() => other?.[0].closePopover());
      expect(done).toBeVisible();

      await user.click(done);
      await waitFor(() => expect(cell).toHaveFocus());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(cell).toHaveAccessibleName('value_0');
    });

    it('opens on Enter with focus on its scrolling body, and shows the content, Close, and every action', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);

      await openDetailsWithKeyboard(user, cell);

      const details = getDetails();
      expect(within(details).getByText('All of value_0')).toBeVisible();
      expect(
        within(details)
          .getAllByRole('button')
          .map((button) => button.textContent || button.getAttribute('aria-label'))
      ).toEqual(['Close cell details', 'Filter for value', 'Filter out value', 'Copy value']);
      expect(within(cell).getByRole('button', { name: 'Expand cell' })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });

    it('opens from Expand cell in the tab', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(2);
      // user-event sets no related target on mouse events, so the pointer seems to leave the cell on
      // its way to the tab. Focus keeps the tab shown meanwhile.
      await user.click(cell);

      await user.click(within(getTab(cell)).getByRole('button', { name: 'Expand cell' }));

      await waitFor(() => expect(getDetailsBody()).toHaveFocus());
      expect(within(getDetails()).getByText('All of value_2')).toBeVisible();
    });

    it('runs an action from the details', async () => {
      const { user } = renderGrid();
      await openDetailsWithKeyboard(user, getValueCell(1));

      await user.click(within(getDetails()).getByRole('button', { name: 'Copy value' }));

      expect(executedActions).toEqual(['copy row-1']);
    });

    it('keeps Tab and Shift+Tab inside the details', async () => {
      const { user } = renderGrid();
      await openDetailsWithKeyboard(user, getValueCell(0));
      const getButton = (name: string) => within(getDetails()).getByRole('button', { name });

      for (const name of [
        'Close cell details',
        'Filter for value',
        'Filter out value',
        'Copy value',
        'Close cell details',
      ]) {
        await user.tab();
        await waitFor(() => expect(getButton(name)).toHaveFocus());
      }
      await user.tab({ shift: true });
      await waitFor(() => expect(getButton('Copy value')).toHaveFocus());
    });

    it('layers Escape: the details, then the cell, and only then the host', async () => {
      const hostKeys: string[] = [];
      const { user } = renderGrid({ onHostKeyDown: (key) => hostKeys.push(key) });
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);
      hostKeys.length = 0;

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(cell).toHaveFocus();
      expect(hostKeys).toEqual([]);

      await user.keyboard('{Escape}');
      expect(hostKeys).toEqual(['Escape']);
    });

    it('closes with Close cell details and returns focus to the cell', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);

      await user.click(within(getDetails()).getByRole('button', { name: 'Close cell details' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(cell).toHaveFocus();
    });

    it('closes from Expand cell in the tab and returns focus to the cell', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);

      await user.click(within(cell).getByRole('button', { name: 'Expand cell' }));

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(cell).toHaveFocus();
    });

    it('stops navigation keys at the details, so they move neither the grid nor its host', async () => {
      const hostKeys: string[] = [];
      const { user } = renderGrid({ onHostKeyDown: (key) => hostKeys.push(key) });
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);
      hostKeys.length = 0;
      const navigationKeys =
        '{ArrowLeft}{ArrowRight}{ArrowUp}{ArrowDown}{Home}{End}{PageUp}{PageDown}';

      // On the body, as right after opening, and on a control inside it.
      await user.keyboard(navigationKeys);
      await user.tab();
      await waitFor(() =>
        expect(
          within(getDetails()).getByRole('button', { name: 'Close cell details' })
        ).toHaveFocus()
      );
      hostKeys.length = 0;
      await user.keyboard(navigationKeys);

      expect(hostKeys).toEqual([]);
      expect(getDetails()).toBeVisible();
      await user.keyboard('{Escape}');
      expect(cell).toHaveFocus();
    });

    it('closes without moving focus on a pointer down outside, which focuses what was clicked', async () => {
      const { user } = renderGrid();
      await openDetailsWithKeyboard(user, getValueCell(0));

      await user.click(screen.getByRole('button', { name: 'Outside the grid' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(screen.getByRole('button', { name: 'Outside the grid' })).toHaveFocus();
    });

    it('hides the tab of its cell when a pointer down on nothing focusable closes it', async () => {
      const { user } = renderGrid();
      await openDetailsWithKeyboard(user, getValueCell(0));

      await user.click(document.body);

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.body).toHaveFocus();
      expect(queryTab(getValueCell(0))).toBeNull();
    });

    it('closes when another cell is clicked, which becomes the active cell', async () => {
      const { user } = renderGrid();
      await openDetailsWithKeyboard(user, getValueCell(0));

      await user.click(getValueCell(3));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(getValueCell(3)).toHaveFocus();
    });

    it('closes once its cell scrolls out of view, keeping focus on the cell where it is', async () => {
      const { user } = renderGrid();
      const cell = getValueCell(0);
      await openDetailsWithKeyboard(user, cell);
      const grid = screen.getByRole('grid');

      // user-event cannot scroll. JSDOM has no layout, so after any scroll the cell measures as an
      // empty box outside the grid's body.
      act(() => {
        grid.scrollTop = 500 * ROW_HEIGHT;
        fireEvent.scroll(grid);
      });

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(cell).toHaveFocus();
      expect(grid.scrollTop).toBe(500 * ROW_HEIGHT);
      // Apart from the header row, the rows above the new window are only the focused cell's row.
      expect(screen.queryByRole('gridcell', { name: 'value_1' })).toBeNull();
      expect(getValueCell(0)).toBe(cell);
      const rowIndexes = screen
        .getAllByRole('row')
        .map((row) => Number(row.getAttribute('aria-rowindex')));
      expect(rowIndexes.filter((rowIndex) => rowIndex < 400)).toEqual([1, 2]);
    });

    it('closes and focuses the nearest cell when its row is removed', async () => {
      const rows = buildRows(20);
      const { user, rerender } = renderGrid({ rows });
      await openDetailsWithKeyboard(user, getValueCell(2));

      rerender(<TestGrid rows={rows.filter(({ id }) => id !== 'row-2')} />);

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(getValueCell(3)).toHaveFocus());
    });

    it('has no axe violations while open', async () => {
      const { user, container } = renderGrid({ rows: buildRows(20) });
      await openDetailsWithKeyboard(user, getValueCell(0));

      // The grid's live region updates on a timer, while axe is still running.
      const { violations }: AxeResults = await act(() =>
        axe.run(
          { include: [container, getDetails()] },
          {
            // JSDOM has no layout or computed colors, so contrast cannot be evaluated.
            rules: { 'color-contrast': { enabled: false } },
          }
        )
      );

      expect(
        violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }))
      ).toEqual([]);
    });
  });
});
