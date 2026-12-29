---
navigation_title: App Menu
description: Declarative menu configuration, item types, overflow, and responsive behavior for Kibana app menus via @kbn/app-menu.
---

# App Menu [chrome-app-menu]

`@kbn/app-menu` provides the types and components for page-level action menus. Most pages pass a
menu config to [`AppHeader`](app-header.md) via its `menu` prop (typed as `AppHeaderMenu`, an alias
for `AppMenuConfig`); import from `@kbn/app-menu` when you need the item types or when mounting
`AppMenuComponent` outside the header.

:::{storybook}
:id: kibana:kbn_ui:app-menu--dashboard-edit-mode-config
:::

## Quick start

```tsx
import { AppHeader, type AppHeaderMenu } from '@kbn/app-header';

const menu: AppHeaderMenu = {
  items: [
    {
      id: 'export',
      label: 'Export',
      iconType: 'exportAction',
      run: (params) => openExportModal({ onClose: params?.returnFocus }),
    },
    {
      id: 'delete',
      label: 'Delete',
      iconType: 'trash',
      overflow: true,
      isDestructive: true,
      run: handleDelete,
    },
  ],
  primaryActionItem: {
    id: 'save',
    label: 'Save',
    iconType: 'save',
    run: handleSave,
  },
};

<AppHeader title="My page" menu={menu} />;
```

## Configuration (`AppMenuConfig`)

| Field | Purpose |
| --- | --- |
| `items` | Secondary action items (`AppMenuItemType[]`), ordered by `order` (ascending, default `0`). |
| `primaryActionItem` | Single emphasized action on the trailing edge (`AppMenuPrimaryActionItem`). Does not count toward the inline item limit. |
| `switch` | Optional toggle rendered to the left of the menu items (`AppMenuSwitch`). At most one per menu. |
| `historyConfig` | Optional `undo` / `redo` buttons rendered to the left of the menu items. |

## Items (`AppMenuItemType`)

Every item requires `id`, `label`, and `iconType`, plus one interaction mode:

- **Button action:** provide `run` (`AppMenuRunAction`).
- **Link:** provide `href` (optional `target` and `run`).
- **Popover menu:** provide `items` (`AppMenuPopoverItem[]`, optional `popoverWidth` and `popoverTestId`). Cannot be combined with `run` or `href`.

Common options:

- `order`: sort key (lower numbers first; default `0`; ties keep array order).
- `overflow: true`: always place the item in the "More" overflow popover instead of inline.
- `isDestructive: true`: danger styling (only allowed on `overflow: true` items).
- `isSelected: true`: pressed visual state (`aria-pressed` inline, highlighted row in overflow) for toggle-style buttons such as a side-panel trigger; ignored on popover triggers.
- `description`: secondary text shown only inside popover menus (sub-items, static items, and overflow items).
- `separator`: `'above' | 'below'` divider when rendered inside a popover menu.
- `disableButton`: `boolean | (() => boolean)`, `isLoading`, `tooltipContent`, `tooltipTitle`, `hidden` (EUI breakpoint sizes).
- `testId`: maps to `data-test-subj`.
- `ebt`: `{ action, detail? }` maps to `data-ebt-action` / `data-ebt-detail` (`data-ebt-element` is always `appMenu`).

### Focus restoration (`returnFocus`)

`run` receives `{ triggerElement, returnFocus, context }`. When an action opens a modal, flyout, or
dialog, call `returnFocus()` on close so keyboard focus returns to the originating control (or the
overflow button if the action was triggered from the "More" menu). Do not use `triggerElement` to
anchor a custom popover — use `items` instead.

### Popover sub-items (`AppMenuPopoverItem`)

Sub-items inside `items` support the same button/link/nested-popover modes, with optional `iconType`
and optional `labelBadgeText` (an inline badge rendered after the label, e.g. `"New"`).

## Primary action (`primaryActionItem`)

Supports three forms:

- **Simple button or link:** `run` and/or `href`.
- **Popover button:** `items` (no `run` or `href`).
- **Split button:** `run` together with `splitButtonProps` (either a secondary `run` action or secondary `items` popover, plus loading/disabled/notification-indicator flags).

## Switch and history

:::{storybook}
:id: kibana:kbn_ui:app-menu--switch-with-items
:::

Use `switch` for a single mode toggle (such as Edit mode) and `historyConfig` for undo/redo controls
placed to the left of the menu items.

## Overflow and item limit

`APP_MENU_ITEM_LIMIT` is `3` (excluding `primaryActionItem`):

- Up to 3 inline items render directly.
- When more than 3 items exist (or any item sets `overflow: true` / static items are present), one
  slot is reserved for the overflow ("More") button, leaving at most 2 inline items and moving the
  rest into the overflow popover.

## Responsive behavior

Inside the Chrome application layout, the menu responds to the application's available width using
the active EUI theme breakpoints (including width changes caused by pushed flyouts):

- `xs`: collapsed (everything, including the primary action, moves into the overflow popover).
- `s`: minimal (primary action + overflow button).
- `m`, `l`, `xl`: expanded (inline items + primary action + overflow button when needed).

When no Chrome application measurement is available, the menu falls back to viewport breakpoints
(`xs`/`s` collapsed, `m`/`l` minimal, `xl` expanded). Pass `breakpointSource="viewport"` on
`AppMenuComponent` only when viewport-based behavior must be preserved.

## Loading skeleton

:::{storybook}
:id: kibana:kbn_ui:app-menu--loading
:::

When rendering inside [`AppHeader`](app-header.md#loading-skeleton), use `AppHeaderLoading`. When
mounting `AppMenuComponent` standalone, use `AppMenuLoading` in the same slot (`buttonCount` is
clamped to `APP_MENU_ITEM_LIMIT`; `hasPrimary` defaults to `true`).

## Strict props

Like [`AppHeader`](app-header.md#strict-props), `AppMenuConfig` is strictly declarative and
data-only: do not add `ReactNode`, `ReactElement`, JSX, or render-prop fields, and do not cast
`FormattedMessage` or other React nodes into labels. The renderer only reads declared fields and
coerces text to plain strings (logging a one-time `console.warn` in development).

## Testing

Use `APP_MENU_TEST_SUBJECTS`, `getAppMenuItemTestSubj`, and `getAppMenuActionButtonTestSubj` from
`@kbn/app-menu` (also re-exported from `@kbn/app-header`).

At narrow widths (the default in jsdom), items collapse into the overflow popover. Open it with
`openAppMenuOverflow` from `@kbn/app-menu/test_helpers` (or `@kbn/app-header/test_helpers`) before
querying menu items:

```ts
import { openAppMenuOverflow } from '@kbn/app-menu/test_helpers';

await openAppMenuOverflow();
expect(await screen.findByTestId('exportButton')).toBeInTheDocument();
```
