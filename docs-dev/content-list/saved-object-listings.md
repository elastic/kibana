---
navigation_title: Saved-object listings
description: Use the client provider for bounded saved-object searches, services, and the Content Editor.
---

# Saved-object listings [content-list-saved-objects]

`ContentListClientProvider`, from `@kbn/content-list-provider-client`, adapts a saved-object search that returns a bounded set of hits. It converts those hits to list items and handles pagination, sorting, and most filters in the browser. Use the [base provider](providers.md) if the backend needs to page or sort the full collection.

## Supply the search function

Pass the Kibana `core` start contract, a unique `id`, the entity labels, and a stable `findItems` function. Forward its search text, tag references, `listingLimit`, and abort signal to your saved-object search, and return `{ hits, total }`.

The provider reads two UI settings from `core`, so you don't wire them: it passes `savedObjects:listingLimit` to `findItems` as `listingLimit`, and starts at `savedObjects:perPage` rows unless you set `features.pagination.initialPageSize`. It fetches up to the listing limit for each search text and tag selection, then pages, sorts, and filters those hits in the browser. Filter counts describe the fetched hits, not the whole collection.

```tsx
<ContentListClientProvider id="reports" core={coreStart} labels={labels} findItems={findReports}>
  <ContentList>
    <ContentListToolbar />
    <ContentListTable title={reportsTitle} />
    <ContentListFooter />
  </ContentList>
</ContentListClientProvider>;
```

## Connect services

The adapter accepts your existing service implementations or the helpers below. Add the ones your list uses.

| Helper from `@kbn/content-list-provider-client` | What it configures |
| --- | --- |
| `createTagsService` | Tag lookup and filtering via `services.tags`. |
| `createFavoritesService` | Favorite state and the Starred filter via `services.favorites`. |
| `createUserProfilesService` | Creator avatars and filtering via `services.userProfiles`. |
| `createContentInsightsService` and `SavedObjectActivityRow` | An activity row for `features.contentEditor.appendRows`. |
| `createDuplicateTitleValidator` | A title validator in `features.contentEditor.customValidators.title`. |
| `withPerformanceMetrics` | A wrapper for a fetch or bulk delete handler to report performance. |
| `useRecentlyAccessedDecoration` | An item decorator, a filter flag and control, and recently viewed sort options. |

The client provider also supports [custom filters](toolbar.md#add-a-custom-filter) and custom sorts defined with `defineContentListSortField`.

## Recently accessed items

`useRecentlyAccessedDecoration` takes your app's recently accessed service. Wrap your search result with `recents.decorate`. Then add the filter (`recents.flag` in `features.flags` and `recents.RecentsFilter` in the toolbar), the **Recently viewed** sort (`recents.sortFields` and `recents.initialSort`), or both.

## Content Editor

Supply `features.contentEditor` with an `onSave` handler and `isReadonly: false`, then render `Action.ContentEditor`. The editor opens read-only unless both are set. The client provider supplies the editor context and connects the action to the flyout. Pass `services.savedObjectsTagging` to enable the editor's tag UI.

```tsx
const features = {
  contentEditor: {
    onSave: updateItemMetadata,
    isReadonly: !canEdit,
    readonlyReason: !canEdit ? missingWritePrivilegesLabel : undefined,
  },
};

<ContentListClientProvider
  id="reports"
  core={coreStart}
  labels={labels}
  findItems={findReports}
  features={features}
  isReadOnly={!canEdit}
>
  <ContentList>
    <ContentListTable title={reportsTitle}>
      <Column.Name />
      <Column.Actions>
        <Action.ContentEditor />
      </Column.Actions>
    </ContentListTable>
  </ContentList>
</ContentListClientProvider>;
```

Items with an edit [restriction](actions.md#restrict-actions), and managed items, open in the editor read-only.
