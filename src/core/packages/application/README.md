# Application

Register an app with `core.application.register` during setup. Registration gives Kibana a route and a mount function, not a running app. For example, [Core's status app](/src/core/packages/apps/browser/src/core_app.ts) has a route but asks [Chrome](/src/core/packages/chrome/README.md) to hide the surrounding shell.

At start, [ApplicationService](/src/core/packages/application/browser-internal/src/application_service.tsx) closes registration and filters out both the app and its mount function when `capabilities.navLinks[appId]` is `false`. Check `coreStart.application.isAppRegistered(appId)` before offering a link to another app. A missing navigation link alone doesn't tell you whether the route exists.

## Mounting and leaving an app

When the route matches an accessible app, [AppContainer](/src/core/packages/application/browser-internal/src/ui/app_container.tsx) supplies an element and [history scoped to the app](/src/core/packages/application/browser-internal/src/scoped_history.ts). Give that history to your router. It already handles the app prefix and becomes inactive when navigation leaves its scope.

The [mount function](/src/core/packages/application/browser/src/app_mount.ts) can load the UI asynchronously, but it must return a **synchronous** unmount function. Use `history.block` to prompt about unsaved changes before leaving. By the time unmount runs, it's too late to cancel navigation.

For [cross-app navigation](/src/core/packages/application/browser/src/contracts.ts), use `getUrlForApp` for an anchor's `href` so opening a new tab still works. For a redirect, use `navigateToApp(appId, { replace: true })` so the Back button doesn't send the user through the redirect again.

Keep the browser contracts separate from `ApplicationService`. Chrome needs application types to build navigation links without loading the router and mounting code.
