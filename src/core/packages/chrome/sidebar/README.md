# Chrome sidebar

The sidebar keeps a plugin's panel open while the user navigates between main applications. [Register a sidebar app](/docs-dev/chrome/sidebar.md) during setup. Chrome owns the panel, so the plugin doesn't need to mount a new copy on each page.

## What survives a reload

- **Which app is open** is tab-specific. At start, [SidebarStateService](/src/core/packages/chrome/sidebar/sidebar/src/services/sidebar_state_service.ts) reads the app ID from `sessionStorage`. It reopens a registered app if `restoreOnReload` is enabled and its status is `available` or `pending`. Use `restoreOnReload: false` for a stateless app that would otherwise reopen empty.
- **Width and app state** use `localStorage`. [SidebarService](/src/core/packages/chrome/sidebar/sidebar/src/services/sidebar_service.ts) keeps separate keys under the base path. Turning off auto-reopen doesn't clear the app's saved state. The [store](/src/core/packages/chrome/sidebar/sidebar/README.md#from-configuration-to-live-state) reads that state only on first access.

Avoid stealing focus when the panel reopens. If focus is inside the [panel](/src/core/packages/chrome/sidebar/sidebar-components/src/components/sidebar_panel.tsx) when it unmounts, Chrome returns focus to the main content. To return it to a specific trigger instead, register a callback with `useSidebarPanel().setOnFocusRescue`.

## Where to import from

- [`@kbn/core-chrome-sidebar`](/src/core/packages/chrome/sidebar/sidebar/README.md) provides types, `createSidebarStore` and app ID validation. Use `@kbn/core-chrome-sidebar/mocks` for Jest setup and start contracts.
- [`@kbn/core-chrome-sidebar-components`](/src/core/packages/chrome/sidebar/sidebar-components/README.md) provides `SidebarHeader`, `SidebarBody`, `useSidebar` and `useSidebarApp`. The [React context](/src/core/packages/chrome/sidebar/sidebar-context/README.md) ships through `kbn-ui-shared-deps-src` so plugins and Chrome share one instance.
- Only Core imports `SidebarService` from `@kbn/core-chrome-sidebar/internal`. It manages registration, persistence and live stores.
