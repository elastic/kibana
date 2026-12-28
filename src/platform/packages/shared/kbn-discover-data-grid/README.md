# `@kbn/discover-data-grid`

`@kbn/discover-data-grid` is an incubating, generic rendered-grid foundation. Discover owns its
initial development, but the package is deliberately free of Discover, document, data-view, query,
and plugin contracts so that it can later move to `@kbn/ui` without redesigning its public API.

The package currently provides:

- generic typed rows and opaque declarative columns;
- required stable row identity;
- a fixed header and contained vertical scroll owner;
- bounded row virtualization with dynamic measurement support;
- scroll position restoration by stable row identity;
- declarative column sizing and pointer column resizing;
- density and appearance options;
- semantic cell actions and cell details, declared per column;
- grid markup styled with EUI design tokens;
- stable logical cell focus, a single composite tab stop, and baseline grid keyboard navigation;
- semantic focus and scroll commands addressed by row and column ID.

TanStack Table and TanStack Virtual are private implementation details. Consumers must not depend on
their table, row, column, cell, state, or virtualizer objects.

## Usage

```tsx
import { createDataGridColumnHelper, DataGrid } from '@kbn/discover-data-grid';

interface ResultRow {
  id: string;
  name: string;
  value: string;
}

const columnHelper = createDataGridColumnHelper<ResultRow>();
const columns = [
  columnHelper.accessor({
    id: 'name',
    header: 'Name',
    getValue: (row) => row.name,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
  columnHelper.accessor({
    id: 'value',
    header: 'Value',
    getValue: (row) => row.value,
    getTextValue: ({ value }) => value,
    renderCell: ({ value }) => value,
  }),
];

const rows: ResultRow[] = [
  { id: 'host-name', name: 'host.name', value: 'example-host' },
];
const getRowId = (row: ResultRow) => row.id;

export const Results = () => (
  <DataGrid
    ariaLabel="Result fields"
    columns={columns}
    rows={rows}
    getRowId={getRowId}
    viewport={{ mode: 'fixed', height: 400 }}
    virtualization={{
      rows: {
        estimatedHeight: 40,
        overscan: 5,
      },
    }}
  />
);
```

Keep `rows`, `columns`, and `getRowId` stable between meaningful changes. Row IDs must be unique and
must continue to identify the same logical row when rows are inserted, removed, or reordered.
Text headers provide their own accessible name. Set a column's optional `ariaLabel` only when its
rendered header needs a different accessible name, such as an icon-only or abbreviated header.
The `viewport` option decides how the grid's scroll viewport gets its height. By default
(`{ mode: 'fill' }`) the grid fills its container, which needs a height of its own, such as a flex
item with a defined size. It is never taller than the screen, even in a taller container, so the
number of mounted rows stays bounded when the container has no height. Use
`{ mode: 'fixed', height }` for a fixed height in pixels, which can be taller than the screen.
The grid does not measure its container: the browser sizes the viewport and the virtualizer observes
it.
Pass `data-test-subj` to give the grid element, the element with the `grid` role, a test subject.
Tests should not rely on any other element the grid renders.
Row virtualization is enabled by default. Its estimated height and overscan can be tuned through
`virtualization.rows`; omitting those options uses the package defaults.

Each column must provide a `getTextValue` callback. It returns the canonical plain-text cell value
copied from a focused cell when there is no text selection. It should match the visible data
semantically and is deliberately separate from `renderCell`, so visual React content never has to be
inspected or converted back into text.

Cells take their accessible name from their rendered content, so links, images, and other semantics
in `renderCell` output stay exposed to assistive technology. Content without visible text, such as an
icon, must provide its own accessible name. In a column with actions or details, a cell is named from
its rendered content alone, so its actions never add to its name.

## Column sizing and resizing

The grid computes every column's width in whole CSS pixels from its own inline size, before layout.
Declare how a column shares that width with its optional `sizing`:

```tsx
columnHelper.accessor({
  id: 'name',
  header: 'Field',
  // 30% of the grid, within 150–350px, when the other column has `grow: 7` (Given a two columns grid).
  sizing: { minWidth: 150, maxWidth: 350, grow: 3 },
  // …
});
```

- `defaultWidth` (default 0) is the width a column starts at. The space left over is shared by
  `grow` (default 1), and a column with `grow: 0` keeps its default width.
- `minWidth` and `maxWidth` bound the computed width. Without `minWidth`, a column computes no
  narrower than 100px, or than its `defaultWidth` or `maxWidth` when smaller. When the minimums do
  not fit, the grid scrolls horizontally rather than shrinking columns below them.
- Without any `sizing`, columns share the width equally.

Every column whose `resizable` is not `false` can be resized with a pointer by dragging the inline
end of its header cell.

A resized width takes precedence over the column's sizing, bounded only by a 40px minimum. The grid
keeps resized widths itself, by column ID, for as long as it is mounted; a column that is removed
and added back keeps its width. A drag previews its width without rendering anything and keeps it
once the drag ends. The grid does not yet report resized widths or accept widths from its consumer,
so it cannot save or restore them.

Keep `sizing` independent of the container's size: the grid follows its own width, so the columns do
not need to change when their container does.

## Density and appearance

`density` sets the cell padding and the text size from the same EUI tokens as EuiDataGrid's
`cellPadding` and `fontSize`. It defaults to `{ cellPadding: 's', fontSize: 's' }`. Rows take the
height of their content, at least one line plus the cell padding, and are measured again when the
density changes.

`appearance` defaults to lines between rows, striped rows, a highlighted row on hover, and an
underlined header:

```tsx
<DataGrid
  // …
  density={{ cellPadding: 'm', fontSize: 's' }}
  appearance={{ border: 'horizontal', stripes: false, rowHover: 'none', header: 'hidden' }}
/>
```

`header: 'hidden'` hides the header visually but keeps it for assistive technology: the column
headers still name their cells, and the row count and row indexes do not change. A hidden header has
no resize handles. While a grid with a hidden header shows all its rows, it borrows room above its
top, as tall as a cell's actions tab, for its first row's tab, and paints above its container
there. Keep that space clear of controls, since the grid takes the pointer there.

## Scroll position

The grid keeps the content in view still while rows change height: a row above the visible rows
that grows or shrinks, as a row scrolled under the header does when its content expands, or as rows
re-wrap after the grid's width changes, moves the scroll position with it.

To restore a scroll position, save the scroll anchor that `onScrollAnchorChange` reports, the row at
the top of the visible rows by row ID and how far the grid is scrolled past that row's top, and
pass it back as `initialScrollAnchor` when the grid mounts again. The grid starts at that row, in its
first painted frame, even when the rows above it now have different heights. It reads
`initialScrollAnchor` only when it mounts, and starts at the top when the anchor's row is not one of
its rows.

```tsx
// Kept by a component that outlives the grid, such as the one that switches between views.
const scrollAnchorRef = useRef<DataGridScrollAnchor>();

<DataGrid
  // …
  initialScrollAnchor={scrollAnchorRef.current}
  onScrollAnchorChange={(anchor) => {
    scrollAnchorRef.current = anchor;
  }}
/>
```

`onScrollAnchorChange` is called as rows come into view while the grid scrolls, and with the exact
offset once scrolling stops. It is not called for the place the grid starts at.

## Cell actions and details

A column can declare operations on its cells with `getActions`, and a fuller view of a cell with
`renderDetails`:

```tsx
columnHelper.accessor({
  id: 'value',
  header: 'Value',
  getValue: (row) => row.value,
  getTextValue: ({ value }) => value,
  renderCell: ({ value }) => value,
  getActions: ({ value }) => [
    { id: 'copy', label: 'Copy value', icon: 'copy', onExecute: () => copyToClipboard(value) },
  ],
  renderDetails: ({ value }) => <EuiText size="s">{value}</EuiText>,
});
```

- `getActions` returns a cell's actions in display order, or an empty array. The grid calls it only
  for the cells that show their actions: the hovered cell, the cell with focus, and the cell whose
  details are open.
- A `DataGridCellAction`'s `id` is unique among its cell's actions, and keeps focus on the action
  when its `label` or `icon` changes. The `label` is plain text: the button's accessible name and
  tooltip, and its text in the details. The `icon` is an EUI `IconType`, and the optional
  `data-test-subj` marks the action's buttons in the tab and the details.
  `onExecute` runs synchronously. With Enter or Space, focus stays on the action; after a click,
  the tab stays and focus left on the action returns to the cell.
- A column with `renderDetails` gives its cells an Expand cell action, last in their tab. The
  details show the rendered content and every action with its label. Keyboard users open them with
  Enter and use the cell's actions there, as in EuiDataGrid, so the details should also render any
  focusable content of the cell, such as its links. F2 moves into the cell's content instead: the
  buttons in the tab are not tab stops. In a column without details, the tab is the only place for
  the actions, so F2 moves to its buttons after the content.
- `renderCell` and `renderDetails` receive `isExpanded` and `closePopover()`. Both renderers see
  `isExpanded` while the cell's details are open. Calling `closePopover()` closes those details
  and returns focus to the cell. It has no effect when the cell's details are closed.
- `visibleActions` limits a cell's tab to its column's first actions; the details still show every
  action. By default the tab shows every action. A column without `renderDetails` shows every
  action in its tab whatever the count, since it has no details to show the others in.

## Control columns and row headers

Row-level controls, such as a button that pins a row, go in `leadingControlColumns`, which come
before the data columns:

```tsx
<DataGrid
  ariaLabel="Fields"
  columns={columns}
  leadingControlColumns={[
    {
      id: 'pin',
      ariaLabel: 'Pin row',
      header: <EuiIcon type="pin" aria-hidden={true} />,
      width: 32,
      renderCell: ({ row }) => <PinButton row={row} />,
      onActivate: ({ row }) => {
        togglePinned(row);
        return row.isPinned ? `Unpinned ${row.name}.` : `Pinned ${row.name}.`;
      },
    },
  ]}
  rows={rows}
  getRowId={getRowId}
/>
```

- A control column has no value and keeps its `width`: it never grows, shrinks, or resizes.
- Its cells have no actions or details. Enter and F2 move into their content, as in any column
  without details, unless the column has `onActivate`.
- `onActivate` makes Enter and Space on a focused cell do what its control does, as they would on a
  button, without moving focus into the cell. F2 still moves into it. `onActivate` returns plain text
  that the grid announces politely.

Screen readers need row context to tell which row a control acts on. When a data column identifies
the rows, such as a name column, set `rowHeader: true` on it. Its cells become row headers, which
screen readers announce as their row's context, and otherwise work like any other cell. The grid
does not require one: when no column identifies the rows, give each control an accessible name that
says which row it acts on.

To show a control only while its row is hovered or its cell has focus, style it with
`DATA_GRID_REVEAL`, which reads the grid's `--kbn-data-grid-reveal` custom property. It is `1`
inside a hovered row and inside a cell that has or contains focus, and `0` elsewhere:

```tsx
import { DATA_GRID_REVEAL } from '@kbn/discover-data-grid';

const revealStyles = css({ opacity: DATA_GRID_REVEAL });
```

## Keyboard and focus behavior

The first time focus enters the grid, it goes to the first body cell of the first row in view, or of
the row that spans the viewport when no row starts in it. The rows do not scroll, but a grid scrolled
sideways scrolls back to its first column. The last surviving
logical cell is restored on later entry, and an empty grid uses the named grid itself as its tab
stop. Static headers are semantic but
are not part of the keyboard navigation plane.

The active cell's row stays rendered while it is scrolled out of view, so focus, including focus
inside the cell's content, survives scrolling. Keys keep working from there, and arrow keys scroll
their destination into view, with room above it for its actions tab. A click that moves focus into a
cell scrolls the cell into view the same way once the click ends, unless it selected text. When rows
are reordered, focus stays on the same logical row and the viewport does not move.

- Arrow keys move one cell without wrapping.
- Home and End move to the first and last cell in the current row.
- Ctrl/Cmd+Home and Ctrl/Cmd+End move to the first and last body cell.
- In a column with details, Enter opens the active cell's details. In a control column with
  `onActivate`, Enter and Space activate the cell, focus stays on it, and the grid announces the
  result. F2, and Enter in other columns, move focus to the cell's first focusable element, taking
  its content first, then, in a column without details, the actions in its tab. In a column with
  details, the buttons in the tab are not tab stops, so F2 moves only into the cell's content, and a
  cell without focusable content ignores it. Cells without focusable content, actions, details, or
  `onActivate` ignore Enter and F2. Cells with any of them tell screen readers what Enter does, and
  entering a cell announces that Escape returns to it.
- While focus is inside a cell's content, Tab and Shift+Tab wrap among that cell's focusable
  elements, including the buttons in its tab in a column without details, and Escape or F2 returns
  focus to the cell. The
  grid looks these elements up when the cell receives focus or a key needs them, and never rewrites
  their `tabindex`. Actions that the column's `visibleActions` leaves out of the tab are in the
  details.
- Enter on the cell, or Expand cell in its tab, opens the cell's details and moves focus into them.
  Tab and Shift+Tab wrap inside them, through their content, then the actions. Arrow keys, Home,
  End, Page Up, and Page Down stay in them, and never move the grid or reach its host.
- Escape is layered. In the details it closes them and returns focus to the cell. Inside the cell it
  returns focus to the cell. On the cell itself the grid does not handle it, so a host such as an
  overlay flyout may. A host only sees an Escape pressed on the cell itself.
- The browser's copy command copies the column-provided text value unless the user has an explicit
  text selection. A control cell has no value, so copying from it leaves the clipboard alone and
  announces that. Multi-cell text selections are copied as tab-separated columns and
  newline-separated rows, without control columns, matching EUIDataGrid.

The grid stays a single Tab stop even when read-only cell content contains incidental focusables,
such as links rendered by a field formatter. Those elements are never Tab stops: keyboard users reach
them with F2, or with Enter, which opens the cell's details in a column with them, and they stay
clickable and reachable through screen-reader link navigation.

- Visually hidden focus guards before and after the grid catch Tab and Shift+Tab entry and move focus
  to the first row in view on the first entry, and later to the logical active cell, scrolling to it
  if it is out of view.
- Tab and Shift+Tab from a cell, or from an empty grid, hand focus to the matching guard, and the
  browser's default Tab continues from there, past the grid.

Consumers that need semantic control can pass `apiRef` and call `focusCell` or `scrollToCell` with a
stable `{ rowId, columnId }` address. Commands return explicit completed, failed, or cancelled
results; they never fall back to an unrelated cell when an address is missing, and scrolling
failures preserve the current active cell and focus.

## Testing

JSDOM has no layout, so a grid rendered in Jest sees an empty viewport and mounts no rows, its
columns have no width to share, and the focusable content of its cells looks hidden, so Enter cannot
move into it. Call `mockDataGridLayout` from `@kbn/discover-data-grid/mocks` before rendering to give
every grid a viewport, a width, fixed row heights, and displayed cell content, so that its rows
virtualize, its columns share its width, and its cells' focusable content is found as they would be
in a browser. Elements outside a grid keep JSDOM's behavior. It returns a
function that restores JSDOM's layout.

```tsx
import { mockDataGridLayout } from '@kbn/discover-data-grid/mocks';

let restoreLayout: () => void;
beforeEach(() => {
  restoreLayout = mockDataGridLayout({ viewportHeight: 400, rowHeight: 34 });
});
afterEach(() => restoreLayout());
```

Use it instead of mocking the grid's virtualizer or focus libraries, or stubbing DOM measurements
yourself.

EUI's Jest build replaces `EuiFocusTrap` with a plain element, so open cell details neither take
focus nor close on a pointer down outside them in Jest. To press keys in the details, focus their
dialog first.

## Intentional initial limits

This foundation slice does not yet expose sorting, pagination, keyboard column resizing, reported,
controlled or restored column widths, a width reset, a density selector, editing, arbitrary pinning,
trailing control columns, horizontal virtualization, external scroll ownership, or low-level body,
row, cell, table, and virtualizer escape hatches.
