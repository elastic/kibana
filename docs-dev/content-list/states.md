---
navigation_title: Loading and empty states
description: Understand Content List rendering phases and customize empty and no-results messages.
---

# Loading and empty states [content-list-states]

`ContentList` replaces its children with an empty prompt when the list has no items. A search with no matches keeps the toolbar so users can change it.

## Empty list

:::{storybook}
:id: kibana:content_management:content-list-states--custom-empty-state
:::

The default prompt builds its title and body from the provider's labels and has no actions. To add a create button or change the copy, pass `ContentListEmptyState` as `emptyState`. Pass any React node, or `null` for no prompt.

```tsx
<ContentList
  emptyState={
    <ContentListEmptyState
      primaryAction={{ label: createReportLabel, onClick: openCreateReport }}
    />
  }
>
  <ContentListToolbar />
  <ContentListTable title={reportsTitle} />
  <ContentListFooter />
</ContentList>;
```

## No results

When an active search or filter returns zero items, the table shows its `noItemsMessage`. Override that prop if the app needs different copy or a custom control to clear the query.

## Render phases

The built-in sections handle these phases. Use `useContentListPhase()` only for a custom section.

| Phase | When it occurs |
| --- | --- |
| `initialLoad` | The first fetch hasn't returned yet. Built-in sections show skeletons. |
| `empty` | No items and no active search or filter. |
| `filtering` | A request is in flight while a search or filter is active. |
| `filtered` | The active search or filter has no matches. |
| `populated` | Anything else. |

Refetches never return to `initialLoad`.
