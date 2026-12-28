# @kbn/core-chrome-sidebar

Call `core.chrome.sidebar.registerApp` in setup, then use `core.chrome.sidebar.getApp(appId)` at start to control that app. The [registry](src/services/sidebar_registry_service.ts) rejects duplicate IDs and checks [isValidSidebarAppId](index.ts). Add production IDs to `VALID_SIDEBAR_APP_IDS`. Reserve `EXAMPLE_APP_ID_PREFIX` (`sidebarExample`) for examples and tests.

If availability depends on an asynchronous check, register once with `status: 'pending'` and use the returned `SidebarAppUpdater` when the check completes. A pending app shows a loading placeholder. Changing the current app to `unavailable` closes it.

## From configuration to live state

```ts
import { createSidebarStore, type SidebarComponentProps } from '@kbn/core-chrome-sidebar';
```

[createSidebarStore](src/create_sidebar_store.ts) returns a `SidebarStoreConfig` with a Zod schema and an actions factory. Pass it as `store` to `registerApp`. On first `getApp`, [SidebarService](src/services/sidebar_service.ts) creates a [live store](src/services/create_live_store.ts) and caches the app API. The factory receives `SetState`, `GetState` and `SidebarContext` helpers. State updates go to a `BehaviorSubject` and `localStorage`.

**The schema must parse `{}`.** Chrome uses it for a new store and as a fallback when persisted state fails validation. Give new fields Zod defaults so older state remains usable. Without a store the component receives only `onClose`, not state or actions. See [reload and focus behavior](/src/core/packages/chrome/sidebar/README.md).

## Entry points

- [Public API](index.ts): `SidebarSetup`, `SidebarStart`, `SidebarApp`, `SidebarAppConfig`, `SidebarAppDefinition`, `SidebarAppId`, `SidebarAppStatus`, `SidebarAppUpdate`, `SidebarAppUpdater`, `SidebarComponentProps` and `SidebarComponentType`. Import components and hooks from [`@kbn/core-chrome-sidebar-components`](/src/core/packages/chrome/sidebar/sidebar-components/README.md).
- `@kbn/core-chrome-sidebar/internal`: Core's [SidebarService](internal.ts). `LiveStore` and `SidebarStorage` are implementation details.
- `@kbn/core-chrome-sidebar/mocks`: use [sidebarServiceMock](mocks.ts) to create setup and start contracts or mock a single app in Jest.
