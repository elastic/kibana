# @kbn/core-http-server-internal

Core uses [HttpService](src/http_service.ts) to manage the preboot and main [HTTP servers](src/http_server.ts). When listening is enabled, the preboot server can answer probes while Core is still starting. Its `registerRoutes` callback can install routes after listening begins. Those routes don't carry over to the main server.

Standard plugins register routes in setup. The main server collects routers until start, when Core stops the preboot listener, installs the routes on Hapi and starts listening. Registering another router on a running main server throws. See [the path through validation and handler context](/src/core/packages/http/README.md#following-a-route).

For tests that only need the plugin contract, use `httpServiceMock`. To exercise the listener transition, use `createHttpService` from [`@kbn/core-http-server-internal/mocks`](mocks.ts), run preboot, setup and start, and stop the service in teardown. The [factory](src/test_utils.mock.ts) constructs a real `HttpService`.

## Why this package is separate

The HTTP server uses `router-server-internal`, which depends on the public router types in `server`. Moving the HTTP implementation into `server` would make the server and router projects depend on each other.
