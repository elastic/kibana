---
navigation_title: Search and filters
description: Configure toolbar controls, register filter dimensions, and render custom filters.
---

# Search and filters [content-list-toolbar]

Start with `<ContentListToolbar />`. It reads the provider's capabilities to render search and the available controls. A selection with a bulk delete handler can also display the [selection action](actions.md#selection-and-bulk-delete).

## Choose toolbar controls

| Control | What enables it |
| --- | --- |
| Search field | Enabled by default. `features.search: false` disables the input. |
| `Filters.Starred` | Favorites service and starred support. |
| `Filters.Tags` | Tag service and [tag facets](providers.md#configure-capabilities). |
| `Filters.CreatedBy` | User profiles service and [creator facets](providers.md#configure-capabilities). |
| `Filters.Sort` | At least one allowed sort. |

Without `Filters` children, the toolbar shows every control the provider supports. Supply `Filters` children to choose which controls appear and in what order; controls you leave out are hidden.

```tsx
const { Filters } = ContentListToolbar;

<ContentListToolbar>
  <Filters>
    <Filters.Tags />
    <Filters.Sort />
  </Filters>
</ContentListToolbar>;
```

## Add a custom filter

:::{storybook}
:id: kibana:content_management:content-list-toolbar--custom-filter
:::

A custom filter describes an app-specific dimension, such as report type or status. Registering it lets users filter by it in the search bar. To also offer a dropdown, create its control and place it inside `Filters`.

With the [client provider](saved-object-listings.md), define the filter and create its control at module scope. The adapter applies it to cached hits in the browser. Register the definition under its ID in `features.filters`, then place its control inside `Filters`.

```tsx
import {
  createFilterControl,
  defineContentListFilter,
} from '@kbn/content-list-provider-client';

const typeFilter = defineContentListFilter({
  id: 'reportType',
  title: reportTypeTitle,
  getItemValue: (item) => item.type,
  options: [
    { value: 'dashboard', label: dashboardLabel },
    { value: 'visualization', label: visualizationLabel },
  ],
});
const ReportTypeFilter = createFilterControl(typeFilter);
const features = { filters: { reportType: typeFilter } };

<ContentListClientProvider
  id="reports"
  core={coreStart}
  labels={labels}
  findItems={findItems}
  features={features}
>
  <ContentList>
    <ContentListToolbar>
      <Filters>
        <ReportTypeFilter />
        <Filters.Sort />
      </Filters>
    </ContentListToolbar>
    <ContentListTable title={reportsTitle} />
  </ContentList>
</ContentListClientProvider>;
```

Omit `options` to list the values present in the items, with counts. Pass `renderOptionContent` to `createFilterControl` to add an icon or other content to each option.

## Filter in your data source

With `ContentListProvider`, register app fields in `features.fields` and flags in `features.flags`. The provider parses them out of the search text and passes them to [`findItems`](providers.md#connect-a-data-source) as `filters`, for your endpoint or in-memory code to apply. For example, `features.flags: [{ flagName: 'archived', modelKey: 'archived' }]` turns `is:archived` into an `archived` flag.

For a custom control, use `useFilterToggle(fieldName)` to write include and exclude selections to the same query as the search box. Load the control's options in your app.
