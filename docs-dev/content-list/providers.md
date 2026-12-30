---
navigation_title: Providers and data sources
description: Fetch items and configure Content List features, URL state, and persistence.
---

# Providers and data sources [content-list-providers]

Pick the provider by where the result set is filtered, sorted, and paged.

| Provider | Use it for |
| --- | --- |
| `ContentListProvider` from `@kbn/content-list` | Any data source. Your `findItems` filters, sorts, and pages, on a server or in memory. |
| [`ContentListClientProvider`](saved-object-listings.md) | Saved-object listings. Your search returns up to the listing limit, and the provider filters, sorts, and pages those hits in the browser. |

## Give the list an identity

Give each list a unique `id`, including lists in different tabs. It scopes the list's cache and saved preferences. Pass translated singular and plural `labels` for the item type; the list uses them in copy such as the empty prompt and the delete dialog.

## Connect a data source

Set `dataSource.findItems` to an async `FindItemsFn`. The provider passes:

| Argument | Meaning |
| --- | --- |
| `searchQuery` | Free-text search after extracting registered filters from the query. |
| `filters` | Structured filters and flags, with resolved IDs for include and exclude values. |
| `sort` | The registered field and direction, when sorting is enabled. |
| `page` | The zero-based page index and page size to return. |
| `signal` | An optional abort signal. Forward it to your fetch call. |

Return `{ items, total }`: the requested page as `ContentListItem` values, and the matched count before pagination. Each item needs a stable `id` and a `title`. Use a `Date` for `updatedAt`, tag IDs for `tags`, and the profile UID for `createdBy`. Apply filters and sort to the whole matching set before taking the page, and map the registered sort keys to the ones your API accepts:

```ts
import type { FindItemsFn } from '@kbn/content-list';

const apiSortFields = new Map([
  ['title', 'name'],
  ['updatedAt', 'updated_at'],
]);

const findItems: FindItemsFn = ({ searchQuery, filters, sort, page, signal }) =>
  searchReports({
    query: searchQuery,
    filters,
    sortField: sort && apiSortFields.get(sort.field),
    sortDirection: sort?.direction,
    offset: page.index * page.size,
    limit: page.size,
    signal,
  });
```

Define `dataSource`, `features`, and `services` outside the component, or memoize them, so renders don't reset the fetch configuration. Free-text search is debounced by 300 ms (`dataSource.debounceMs`). After an app-owned mutation, call `useContentListItems().refetch()`.

## Configure capabilities

| Capability | Provider configuration |
| --- | --- |
| Search, sort, selection | On by default. Pass `false` to turn one off. |
| Pagination | On by default. Set `features.pagination.initialPageSize` to change the page size. |
| Tags | `services.tags`. With `ContentListProvider`, also `features.tags.getFacets`, or the Tags filter has no options. |
| Starred | `services.favorites`. |
| Created by | `services.userProfiles`. With `ContentListProvider`, also `features.userProfiles.getFacets`, or the Created by filter has no options. |
| Row links and actions | `item.getHref` and [`item.actions`](actions.md). `isReadOnly` turns off editing, deleting, and selection. |

Each capability is on when its service is present; pass `false` in `features` to turn it off. The client provider builds the tag and creator facets for you. [Toolbar controls](toolbar.md) and [column presets](table.md) appear only for the capabilities the provider supports.

## URL and saved preferences

Inside a React Router context, the provider keeps the query in the `q` URL parameter and the sort in `sort=field:direction`. Only the first list mounted on a route does this. Set `features.urlSync: false` on a secondary list or a list in a flyout. The user's last sort and page size are saved locally per list, and win over `features.sorting.initialSort` (default `title:asc`) and `features.pagination.initialPageSize`. A `sort` in the URL wins over both for that visit, without being saved.

## Read and update list state

Use these hooks for custom list UI. The built-in components already use them.

| Hook | Use it to |
| --- | --- |
| `useContentListConfig()` | Read labels, capabilities, feature config, and `allowedSorts.options` or `allowedSorts.isAllowed`. |
| `useContentListItems()` | Read `items`, `totalItems`, fetch status, and errors, or refetch the list. |
| `useContentListPhase()` | Branch on the [current render phase](states.md). |
| `useContentListSort()` and `useContentListPagination()` | Read and change sort and page state. |
| `useContentListSearch()` and `useContentListFilters()` | Read and change query text or clear structured filters while preserving free text. |
| `useFilterToggle(fieldName)` | Toggle an include or exclude value for a [custom filter control](toolbar.md#filter-in-your-data-source). |
| `useContentListSelection()` | Read, set, or clear the current selection. |
