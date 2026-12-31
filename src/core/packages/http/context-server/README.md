# @kbn/core-http-context-server

The [context container](src/context_container.ts) decides which properties a route handler sees. A plugin sees Core's contexts, its own and those of its dependencies. A TypeScript declaration alone doesn't expose a provider. If a context is missing, check the plugin dependency map and the source ID used to register the router.

Core installs its accessors first. A provider receives only the accessors already installed for contexts visible to both the handler and the provider. It never receives its own accessor. Names must be unique; `resolve` is reserved for awaiting several contexts together.

Reading a property invokes its provider lazily. The container caches the provider promise for that request, so repeated reads share the work. The [Core provider](/src/core/packages/http/request-handler-context-server/README.md) separately decides how to construct clients inside `context.core`.

There is no public contract. Core imports `ContextService` from [`/internal`](internal.ts); tests can import `contextServiceMock` and `contextMock` from [`@kbn/core-http-context-server/mocks`](mocks.ts).
