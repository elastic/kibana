# @kbn/core-logging-browser

In a browser plugin with ID `myPlugin`, `initializerContext.logger.get('search')` logs under `plugins.myPlugin.search`. The [plugin initializer](/src/core/packages/plugins/browser-internal/src/plugin_context.ts) supplies the prefix. Use a stable name: [BrowserLoggingSystem](src/logging_system.ts) caches a logger per context for the lifetime of the page.

If debug messages are missing, check `logging.browser.loggers` for that context, then its parents and finally `logging.browser.root`. [Rendering](/src/core/packages/rendering/server-internal/src/rendering_service.tsx) injects the browser configuration into the page, so reload to pick up a change. The [console appender](src/appenders/console_appender.ts) writes to the browser console, not to [server appenders](/src/core/packages/logging/server/README.md).

## Entry points

- `@kbn/core-logging-browser/internal`: private Core types and implementation.
- `@kbn/core-logging-browser/mocks`: test doubles for use in tests only.
