---
navigation_title: Actions and selection
description: Wire row links and actions, restrict operations, and handle bulk selection in Content List.
---

# Actions and selection [content-list-actions]

The table controls where an action appears and the provider controls what it does. Supply handlers in `item.actions` and use `ContentListTable.Action` children in `Column.Actions` to choose their order.

:::{storybook}
:id: kibana:content_management:content-list-table--actions-and-selection
:::

## Row actions

| Declaration | Configuration |
| --- | --- |
| `Action.Edit` | `item.actions.edit.onItemAction` or `getItemActionHref`. |
| `Action.Delete` | `item.actions.delete.onBulkAction`. A row delete passes one item through the shared confirmation dialog. |
| `Action.ContentEditor` | `features.contentEditor.open` on the base provider. The [client provider](saved-object-listings.md#content-editor) wires the metadata editor from its feature config. |
| `Action` | Supply an `id`, name, and optional icon and description. Match its ID to an entry in `item.actions` with a callback or link. |

Use `getItemActionHref` rather than `onItemAction` for navigation, so the action stays a link with keyboard and browser link behavior. Give each custom action a translated `name` that says what it does. An icon-only action uses it as its accessible name.

An empty `Column.Actions` shows the built-in actions that have handlers. Add children to choose, reorder, or add actions.

```tsx
const { Action, Column } = ContentListTable;

const item: ContentListItemConfig = {
  actions: {
    edit: { getItemActionHref: getEditHref, restriction: getEditRestriction },
    duplicate: { onItemAction: duplicateReport },
    delete: { onBulkAction: deleteReports, restriction: getDeleteRestriction },
  },
};

<ContentListProvider id="reports" labels={labels} dataSource={dataSource} item={item}>
  <ContentList>
    <ContentListToolbar />
    <ContentListTable title={reportsTitle}>
      <Column.Name />
      <Column.Actions>
        <Action.Edit />
        <Action id="duplicate" name={duplicateLabel} description={duplicateLabel} icon="copy" />
        <Action.Delete />
      </Column.Actions>
    </ContentListTable>
    <ContentListFooter />
  </ContentList>
</ContentListProvider>;
```

## Restrict actions

A `restriction(item)` callback returns a translated reason to disable the action for that item, or `undefined` to allow it. The provider's `isReadOnly` prop disables the built-in edit and delete actions and selection, but not custom actions.

## Selection and bulk delete

Selection is on by default for a writable list; set `features.selection: false` to turn it off. Use `features.selection.selectable` and `selectableMessage` to disable and explain specific rows.

With `item.actions.delete.onBulkAction` configured, selecting rows shows a bulk delete button in the toolbar. The confirmation skips restricted items and refetches on success. Rows that can't be deleted can't be selected either.
