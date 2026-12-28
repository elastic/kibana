# @kbn/core-http-server-internal

Core uses [HttpService](src/http_service.ts) to manage the preboot and main [HTTP servers](src/http_server.ts). When listening is enabled, the preboot server can answer probes while Core is still starting. Its `registerRoutes` callback can install routes after listening begins. Those routes don't carry over to the main server.

Standard plugins register routes in setup. The main server collects routers until start, when Core stops the preboot listener, installs the routes on Hapi and starts listening. Registering another router on a running main server throws. See [the path through validation and handler context](/src/core/packages/http/README.md#following-a-route).

For tests that only need the plugin contract, use `httpServiceMock`. To exercise the listener transition, use `createHttpService` from [`@kbn/core-http-server-internal/mocks`](mocks.ts), run preboot, setup and start, and stop the service in teardown. The [factory](src/test_utils.mock.ts) constructs a real `HttpService`.

## Handler context

The [context container](src/context/context_container.ts) decides which properties a route handler sees. A plugin sees Core's contexts, its own and those of its dependencies. A TypeScript declaration alone doesn't expose a provider. If a context is missing, check the plugin dependency map and the source ID used to register the router.

Core installs its accessors first. A provider receives only the accessors already installed for contexts visible to both the handler and the provider. It never receives its own accessor. Names must be unique; `resolve` is reserved for awaiting several contexts together.

Reading a property invokes its provider lazily. The container caches the provider promise for that request, so repeated reads share the work. The [Core provider](/src/core/packages/http/request-handler-context-server/README.md) separately decides how to construct clients inside `context.core`.

Core imports `ContextService` from the [package root](index.ts). Tests can import `contextServiceMock` and `contextMock` from [`@kbn/core-http-server-internal/mocks`](mocks.ts).

## Why this package is separate

The HTTP server uses `router-server-internal`, which depends on the public router types in `server`. Moving the HTTP implementation into `server` would make the server and router projects depend on each other.
