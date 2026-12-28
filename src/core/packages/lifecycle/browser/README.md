# @kbn/core-lifecycle-browser

Register an application with [CoreSetup](src/core_setup.ts). Use [CoreStart](src/core_start.ts) for services the running app needs, such as rendering. A mount callback registered during setup can wait for those services when the user opens the app:

```ts
core.application.register({
  id: 'myPlugin',
  title: 'My plugin',
  async mount(params) {
    const [coreStart, dependencies, ownStart] = await core.getStartServices();
    return mountApp(params, coreStart, dependencies, ownStart);
  },
});
```

`CoreSetup<TPluginsStart, TStart>` types the last two tuple entries. [The plugin wrapper](/src/core/packages/plugins/browser-internal/src/plugin.ts) publishes the tuple when this plugin returns its start contract. Don't make setup depend on that promise. The [setup mock](src/core_setup.mock.ts) resolves it immediately, so a test using `coreLifecycleMock.createCoreSetup()` won't catch that timing mistake.

Core assembles `InternalCoreSetup` and `InternalCoreStart` for its own services. The [plugin context](/src/core/packages/plugins/browser-internal/src/plugin_context.ts) scopes those services to the plugin; use the public contracts when typing plugin code.

## Entry points

- `@kbn/core-lifecycle-browser`: `CoreSetup` and `CoreStart` for plugins.
- `@kbn/core-lifecycle-browser/internal`: `InternalCoreSetup` and `InternalCoreStart` for Core only.
- `@kbn/core-lifecycle-browser/mocks`: `coreLifecycleMock` for tests.
