# @kbn/core-application-browser-internal

[ApplicationService](src/application_service.tsx) maps Kibana URLs to the apps that own them. Plugins call `coreSetup.application.register` during setup. The route defaults to `/app/{id}`. Don't include the HTTP base path in a custom `appRoute`; Core adds it.

At start, Core closes registration and filters apps using [capabilities](/src/core/packages/capabilities/browser/README.md). An explicit `false` in `navLinks[appId]` excludes both the app and its mount function. If the mount function is missing or the app's status isn't `AppStatus.accessible`, the [app container](src/ui/app_container.tsx) shows the not-found screen instead of mounting the app.

Use the [scoped history](src/scoped_history.ts) supplied to `mount` for navigation within the app and `coreStart.application.navigateToApp` to switch apps. **Don't reuse a previous mount's history.** Once navigation leaves its scope, `push` and `replace` throw.

To prompt about unsaved changes, the [mount contract](/src/core/packages/application/browser/src/app_mount.ts) recommends `history.block` over `onAppLeave`. Return a synchronous cleanup function from `mount`, even if mounting is asynchronous.

For tests, use `applicationServiceMock` for app registration and navigation, or `scopedHistoryMock` for routing within a mounted app. Both are available from [`@kbn/core-application-browser-internal/mocks`](mocks.ts).
