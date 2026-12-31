# @kbn/core-lifecycle-server

A preboot plugin receives [CorePreboot](src/core_preboot.ts) in `setup`. It can hold standard setup while configuration is incomplete, but it never receives `start`. The [plugin service](/src/core/packages/plugins/server-internal/src/plugins_service.ts) stops preboot plugins before starting standard plugins.

For a standard plugin, register routes with [CoreSetup](src/core_setup.ts). Use `await context.core` inside the handler for [request-scoped clients](/src/core/packages/http/request-handler-context-server/README.md). If the handler also needs a plugin's start contract, capture `core.getStartServices` during setup and call it inside the handler.

**Don't await `getStartServices()` in setup or in your own `start`.** The [wrapper](/src/core/packages/plugins/server-internal/src/plugin.ts) resolves this `StartServicesAccessor` only after your start contract resolves. It returns a tuple of [CoreStart](src/core_start.ts), your dependencies' start contracts and your own. `core.createRequestHandlerContext(request)` also waits for that tuple.

Use `coreLifecycleMock` for plugin tests. Its [setup mock](src/core_setup.mock.ts) supplies a resolved tuple, unlike a real boot. Reserve [coreInternalLifecycleMock](internal.mocks.ts) for Core code that consumes the internal preboot, setup or start contracts.

## Entry points

- `@kbn/core-lifecycle-server`: `CorePreboot`, `CoreSetup`, `CoreStart` and `StartServicesAccessor`.
- `@kbn/core-lifecycle-server/internal`: `InternalCorePreboot`, `InternalCoreSetup` and `InternalCoreStart` for Core only.
- `@kbn/core-lifecycle-server/mocks`: `coreLifecycleMock` for plugin tests.
- `@kbn/core-lifecycle-server/internal.mocks`: `coreInternalLifecycleMock` for Core tests only.
