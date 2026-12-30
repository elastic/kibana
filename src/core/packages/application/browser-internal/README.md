# @kbn/core-application-browser-internal

[ApplicationService](src/application_service.tsx) maps Kibana URLs to the apps that own them. Plugins call `coreSetup.application.register` during setup. The route defaults to `/app/{id}`. Don't include the HTTP base path in a custom `appRoute`; Core adds it.

At start, Core closes registration and filters apps using [capabilities](/src/core/packages/capabilities/browser/README.md). An explicit `false` in `navLinks[appId]` excludes both the app and its mount function. If the mount function is missing or the app's status isn't `AppStatus.accessible`, the [app container](src/ui/app_container.tsx) shows the not-found screen instead of mounting the app.

Use the [scoped history](src/scoped_history.ts) supplied to `mount` for navigation within the app and `coreStart.application.navigateToApp` to switch apps. **Don't reuse a previous mount's history.** Once navigation leaves its scope, `push` and `replace` throw.

`history.block` can prompt about unsaved changes during navigation, but not when the user closes or reloads the tab. In React, [`useUnsavedChangesPrompt`](/src/platform/packages/shared/kbn-unsaved-changes-prompt/src/unsaved_changes_prompt/unsaved_changes_prompt.tsx) handles both navigation and `beforeunload`.

Return a synchronous cleanup function from [`mount`](/src/core/packages/application/browser/src/app_mount.ts), even if mounting is asynchronous.

For tests, use `applicationServiceMock` for app registration and navigation, or `scopedHistoryMock` for routing within a mounted app. Both are available from [`@kbn/core-application-browser-internal/mocks`](mocks.ts).

## Why this package is separate

Application uses Overlays, which reaches Chrome through `@kbn/react-kibana-context-render` and `@kbn/react-kibana-context-root`. Chrome already depends on the public Application contract. Combining the contract and implementation would create a TypeScript project cycle: Application → Overlays → React context providers → Chrome → Application.
