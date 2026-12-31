# @kbn/app-menu

Types and `AppMenuComponent` for the Kibana app menu.

See [`docs-dev/chrome/app-menu.md`](../../../../../../docs-dev/chrome/app-menu.md) for the full
usage guide, item types, overflow and responsive behavior, and testing (published to Elastic
Internal Docs).

Most pages should pass `menu` to [`AppHeader`](../../app-header) (typed as `AppHeaderMenu`). Use
this package when you need item types (`AppMenuItemType`, `AppMenuPopoverItem`, …) or when you must
mount `AppMenuComponent` outside the header.

[`@kbn/ui-app-menu`](../../../../../platform/kbn-ui/app-menu) is the portable implementation.
