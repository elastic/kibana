# @kbn/core-http-server-internal

Core uses [HttpService](src/http_service.ts) to manage the preboot and main [HTTP servers](src/http_server.ts). When listening is enabled, the preboot server answers unmatched requests with `503` and `Retry-After: 30` while Core is starting. Its `registerRoutes` callback can install routes after listening begins. Those routes don't carry over to the main server.

Standard plugins register routes in setup. The main server collects routers until start, when Core stops the preboot listener, installs the routes on Hapi and starts listening. Registering another router on a running main server throws. See [the path through validation and handler context](/src/core/packages/http/README.md#following-a-route).

## Handler context

The [context container](src/context/context_container.ts) decides which properties a route handler sees. A plugin sees Core's contexts, its own and those of its dependencies. Context names must be unique and `resolve` is reserved. A TypeScript declaration alone doesn't expose a provider. If a context is missing, check the plugin dependency map and the source ID used to register the router.

Registering a provider doesn't run it. The first read of `context.core` invokes the [Core provider](/src/core/packages/http/request-handler-context-server/README.md), which decides how to construct its clients. The container caches the provider promise for that request, so repeated reads share the work. Use `await context.core` for one context or `await context.resolve(['core', 'myPlugin'])` for independent contexts together.

Core installs its accessors first. A provider can read a context as a direct property only if its accessor is already installed and both the handler and the provider can see it. A provider never receives its own accessor. Providers share the handler's `resolve` function, which reads from the full handler context, not the provider's direct properties.

Core imports `ContextService` from the [package root](index.ts). For context-only tests in Core, import `contextServiceMock` or `contextMock` from [`@kbn/core-http-server-internal/context.mocks`](context.mocks.ts). Unlike the full HTTP mocks, this entry avoids loading the request implementation, which patches Node and Hapi request prototypes.

## Choosing a test server

Use `httpServiceMock` from `@kbn/core-http-server-internal/mocks` to check calls to the plugin contract. Keep the integration helpers out of this entry point so importing a mock doesn't load the server implementation.

To exercise the listener transition or send requests through a real [router](/src/core/packages/http/router-server-internal/README.md), import [`createHttpService()`](src/test_utils.mock.ts) from [`@kbn/core-http-server-internal/test_helpers`](test_helpers.ts). Await `preboot()` and `setup()`, register routes with the returned `createRouter`, then await `start()` before sending requests to `server.listener`. Await `stop()` in teardown.

That helper [supplies an empty handler context](src/context/context_container.mock.ts). If a route needs `(await context.core).savedObjects`, use [`setupServer()`](/src/core/packages/test-helpers/test-utils/src/setup_server.ts) instead. It runs preboot and setup and registers mocked Core clients in a real context container. Register routes, then await `server.start()` and call `await server.stop()` in teardown.

## Why this package is separate

The HTTP server uses `router-server-internal`, which depends on the public router types in `server`. Moving the HTTP implementation into `server` would make the server and router projects depend on each other.
