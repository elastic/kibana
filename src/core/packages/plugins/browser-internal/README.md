# @kbn/core-plugins-browser-internal

The browser doesn't rediscover plugins. [PluginsService](src/plugins_service.ts) builds wrappers in the order supplied by the [server](/src/core/packages/plugins/server-internal/README.md). For a missing plugin, first check whether [Rendering](/src/core/packages/rendering/server-internal/src/filter_ui_plugins.ts) included it on this page. If it did, the [bundle reader](src/plugin_reader.ts) expects `plugin/<id>/public` in `window.__kbnBundles__` with a `plugin` initializer or a DI `module`.

During setup and start, each plugin gets contracts already returned by its required and present optional dependencies. A runtime-only dependency doesn't affect that order. The [resolver](/src/core/packages/plugins/common/src/plugin_contract_resolver.ts) throws for names outside the browser's dependency map and reports `{ found: false }` for a permitted dependency with no contract entry.

`core.plugins.onStart(...)` waits for the whole start pass. In contrast, [getStartServices](/src/core/packages/lifecycle/browser/README.md) waits for the calling plugin's own start result. Use the latter in an app mount that needs its ordinary start dependencies.

Core calls stop in reverse setup order. To test Core's behavior with a missing optional plugin, use [pluginsServiceMock](mocks.ts) to supply just the contracts present on that page.

## Why this package is separate

The plugin implementation depends on `@kbn/core-di-browser`, which already references `@kbn/core-plugins-browser`. Merging this implementation into the public package would create a TypeScript project cycle between Plugins and dependency injection.

## Entry points

- `@kbn/core-plugins-browser-internal`: Core implementation.
- `@kbn/core-plugins-browser-internal/mocks`: test doubles.
