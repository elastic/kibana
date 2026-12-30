---
navigation_title: Tables and columns
description: Choose built-in columns, render custom cells, and configure sorting and column width.
---

# Tables and columns [content-list-table]

`ContentListTable` reads rows and list state from the provider. Without column children, the table uses **Name**, **Last updated**, and **Actions** when actions are available. Declaring columns replaces the defaults. JSX order determines the order users see.

## Built-in columns

| Column | What it renders |
| --- | --- |
| `Column.Name` | Item title, with its description and, when tags are supported, its tags. Set `showDescription` or `showTags` to `false` to hide them. Set `showStarred` to add an inline star button. |
| `Column.UpdatedAt` | Relative time from `item.updatedAt`. |
| `Column.CreatedBy` | A profile avatar that toggles a creator filter. Requires user profile support. |
| `Column.Starred` | A star toggle in its own column. Requires favorites support. |
| `Column.Actions` | Row actions from [action declarations and provider handlers](actions.md). |

To make each title a link, pass a `getHref` function in the provider's `item` prop, for example `item={{ getHref: ({ id }) => getReportUrl(id) }}`.

## Custom columns

:::{storybook}
:id: kibana:content_management:content-list-table--custom-column
:::

Use the base `Column` when you own the cell rendering. Provide an `id`, a short translated header `name`, and `render(item)`. To share a column across lists, define it once with `createColumn`.

```tsx
const { Column } = ContentListTable;

<ContentListTable title={reportsTitle}>
  <Column.Name />
  <Column.UpdatedAt />
  <Column
    id="status"
    name={statusTitle}
    width="12em"
    minWidth="10em"
    maxWidth="16em"
    truncateText
    render={(item) => <EuiBadge>{getStatusLabel(item)}</EuiBadge>}
  />
</ContentListTable>;
```

## Size and sort columns

Use `em` widths. `width` sets the preferred width, `minWidth` keeps the header readable and wins over `width`, and `maxWidth` paired with `width` holds the column at that size. Built-in columns have sensible defaults, so set widths only where you need to. A custom `Column` has none. Set `compressed` for smaller text and tighter cell padding.

The sortable fields are `title` and `updatedAt` by default. Register others in `features.sorting.fields`; a custom column sorts by its `field`, or its `id` when it has no `field`. A field list replaces the defaults, so include `title` and `updatedAt` to keep them.
