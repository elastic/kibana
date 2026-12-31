# @kbn/core-plugins-common

Prefer the [dependencies passed to `setup` and `start`](/src/core/packages/plugins/README.md). Use `core.plugins.onSetup` or `core.plugins.onStart` only as a temporary way around a cycle, and track its removal in an issue.

**Don't await `onSetup` in `setup`, or `onStart` in `setup` or `start`.** Even if the requested plugin has already returned its contract, the [resolver](src/plugin_contract_resolver.ts) waits for the entire phase to finish. On the server, waiting inside the phase can make the plugin time out. Use `.then()` as in the [contract examples](src/contracts.ts) and return from the lifecycle method. Don't rely on callback order.

The resolver checks the calling plugin's `requiredPlugins`, `optionalPlugins` and `runtimePluginDependencies` before it queues a request. In the browser, the [server](/src/core/packages/plugins/server-internal/src/plugins_system.ts) has already filtered the first two lists to UI plugins. A lookup outside these lists throws immediately. A permitted name missing from the completed phase's contract map yields `{ found: false }` instead. Check `found` before reading `contract`.

## Why this package is separate

`@kbn/core-plugins-browser` already depends on `@kbn/core-lifecycle-browser` for `CoreSetup` and `CoreStart`. Those [lifecycle types](/src/core/packages/lifecycle/browser/src/core_setup.ts) in turn need the `plugins` contracts. Putting the contracts in `@kbn/core-plugins-browser` would create a TypeScript project cycle. The [server](/src/core/packages/lifecycle/server/src/core_setup.ts) has the same constraint: `@kbn/core-plugins-server` already depends on `@kbn/core-lifecycle-server`.

Both Lifecycle projects import only types from `@kbn/core-plugins-common`. Each plugin system creates its own resolver from `@kbn/core-plugins-common/internal`. The [test double](mocks.ts) from `@kbn/core-plugins-common/mocks` records calls but doesn't queue or resolve requests.
