# @kbn/core-plugins-server-internal

[PluginsService](src/plugins_service.ts) reads configuration descriptors before deciding which plugins are enabled. Even a disabled plugin's server entry can load at this point. Keep configuration independent of `plugin.ts` and import the implementation inside the async `plugin` initializer. [PluginWrapper](src/plugin.ts) calls that initializer later for plugins selected for setup.

## Why this package is separate

The plugin implementation depends on `@kbn/core-di-server`, which already references `@kbn/core-plugins-server`. Merging this implementation into the public package would create a TypeScript project cycle between Plugins and dependency injection.

## Which plugins run

A missing, disabled or incompatible required dependency can disable its dependants transitively. [PluginsSystem](src/plugins_system.ts) orders required and present optional dependencies before consumers, rejects cycles and supplies the UI plugin order to the [browser](/src/core/packages/plugins/browser-internal/README.md). Preboot and standard plugins have separate systems. Only standard plugins start.

Runtime-only dependencies don't add ordering constraints. The [resolver](/src/core/packages/plugins/common/src/plugin_contract_resolver.ts) settles queued `onSetup` and `onStart` requests after the corresponding pass. Don't await `onSetup` in `setup` or `onStart` in `setup` or `start`: the loop can't finish until your method returns.

## Started versus initialized

After all standard plugins start, the [deferred initialization engine](src/deferred_init/deferred_init_engine.ts) launches `initialize()` calls without waiting for each to finish. If an operation needs that work, await [initializerContext.initialization.initialize()](/src/core/packages/plugins/server/src/plugin_initialization.ts) in the operation, not in `start()`. Even a plugin with no `initialize` waits until the start pass is over.

Core can stop plugins concurrently. Don't rely on a dependant finishing shutdown before its dependency stops. To test the Core orchestration without discovery, use the server's [pluginServiceMock](mocks.ts).

## Entry points

- `@kbn/core-plugins-server-internal`: Core-only service, wrapper and types. Existing tooling uses the [configuration path constants](src/constants.ts) to enable all plugins. The [exposure check](/src/core/packages/core/server/integration_tests/exposed_config_keys/exposed_config_keys.test.ts) uses `getExposedConfigKeys` to enumerate browser-visible settings.
- `@kbn/core-plugins-server-internal/mocks`: `pluginServiceMock` for tests.
