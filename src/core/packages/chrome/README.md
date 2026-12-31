# Chrome

[Application](/src/core/packages/application/README.md) decides which app to mount. Chrome renders the shell around it. At start, [ChromeService](/src/core/packages/chrome/browser-internal/src/chrome_service.tsx) connects the [plugin API](/src/core/packages/chrome/browser/src/contracts.ts) to the state that the [shell components](/src/core/packages/chrome/browser-components/README.md) display.

## What changes when you navigate

The [navigation links service](/src/core/packages/chrome/browser-internal/src/services/nav_links/nav_links_service.ts) derives links from available apps and their deep links, skipping chromeless apps. [Project navigation](/src/core/packages/chrome/browser-internal/src/services/project_navigation/README.md) tracks which link is active. The [layout](/src/core/packages/chrome/layout/README.md) decides where the navigation, header and [sidebar](/src/core/packages/chrome/sidebar/README.md) appear.

When the app ID changes, Chrome [clears per-app state](/src/core/packages/chrome/browser-internal/src/side_effects/app_change_handler.ts), including the app header, menu, classic breadcrumbs and document title. Moving between routes **inside** an app doesn't change its ID. Keep [AppHeader](/src/core/packages/chrome/app-header/README.md) with the route that owns it so an old title or action doesn't carry over.

Color mode follows a different lifecycle. [Chrome listens for live changes](/src/core/packages/chrome/browser-internal/src/side_effects/sync_color_mode.ts) from both `uiSettings` and `settings.client` because they have separate caches. Advanced Settings writes through the latter. Updating [Theme](/src/core/packages/theme/browser/README.md) changes the page without saving a preference.

Components read Chrome through [hooks](/src/core/packages/chrome/browser-hooks/README.md) and context. Keep the hooks, context and internal types independent of the service implementation to avoid a dependency cycle. [Chrome mocks](/src/core/packages/chrome/browser-mocks/README.md) provide the same context in tests.
