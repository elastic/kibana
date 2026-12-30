---
navigation_title: Migrate from EUI tables
description: Replace an EUI table's list wiring with Content List while preserving data and user interactions.
---

# Migrate from EUI tables [content-list-migrate-from-eui]

Use this guide to move a listing built with `EuiBasicTable` or `EuiInMemoryTable`. Keep your data service and cell renderers; the provider and its components replace the table's state, search, and pagination.

## Match the provider to the data

- **`EuiBasicTable` with a paginated endpoint**: use `ContentListProvider`, and move the fetch from `onChange` or an effect into [`dataSource.findItems`](providers.md#connect-a-data-source).
- **`EuiInMemoryTable` with an array in the browser**: use `ContentListProvider` with an in-memory `findItems`, as in the [overview example](index.md#build-a-list). `EuiInMemoryTable` searched, sorted, and paged for you; now `findItems` does it.
- **A saved-object search with a listing limit**: use [`ContentListClientProvider`](saved-object-listings.md), which filters, sorts, and pages the hits for you.

## Migrate the table and controls

| Existing EUI setup | Content List equivalent |
| --- | --- |
| `items`, `itemId`, `loading` | Return items with an `id` and `title` from `findItems`. The provider tracks loading. |
| `tableCaption` | The required, translated `title` on `ContentListTable`. |
| `columns` | `Column.Name` and `Column.UpdatedAt` where they fit; [custom columns](table.md#custom-columns) for the rest. |
| A title column that renders a link | `Column.Name`, with a `getHref` function in the provider's `item` prop. |
| `sorting` and `onChange` | [`features.sorting`](table.md#size-and-sort-columns), mapped to your API in `findItems`. Keep the default sort with `features.sorting.initialSort`. |
| `search` and `EuiSearchBar` | [`ContentListToolbar`](toolbar.md). |
| `search.filters` | Built-in Tags, Created by, and Starred controls; [`features.flags`](toolbar.md#filter-in-your-data-source) for `is` filters; a [custom filter](toolbar.md#add-a-custom-filter) for field values. |
| `pagination` | `ContentListFooter`. Keep the default page size with `features.pagination.initialPageSize`. |
| `selection`, `actions`, and a delete dialog | [Actions and selection](actions.md). Delete has a built-in confirmation. |
| `noItemsMessage` | The same prop on `ContentListTable` for no search results; `emptyState` on `ContentList` for an empty collection. |
| `compressed`, `tableLayout`, `responsiveBreakpoint` | The same props on `ContentListTable`. `tableLayout` defaults to `auto`, not `fixed`. |

## Move a column renderer

Take an EUI table with a title column and a status renderer:

```tsx
<EuiBasicTable
  items={reports}
  itemId="id"
  columns={[
    { field: 'title', name: nameLabel },
    {
      field: 'status',
      name: statusLabel,
      render: (status: ReportStatus) => <ReportStatusBadge status={status} />,
    },
  ]}
/>;
```

`Column.Name` replaces the title column. For other columns, `render` gets the whole item instead of the field value. Fields your app adds, such as `status`, are typed `unknown`, so check them before passing them to your cell component:

```tsx
import { ContentListTable, type ContentListItem } from '@kbn/content-list';

const { Column } = ContentListTable;

const renderStatus = ({ status }: ContentListItem) =>
  isReportStatus(status) ? <ReportStatusBadge status={status} /> : null;

<ContentListTable title={reportsTitle}>
  <Column.Name />
  <Column id="status" name={statusLabel} render={renderStatus} />
</ContentListTable>;
```
