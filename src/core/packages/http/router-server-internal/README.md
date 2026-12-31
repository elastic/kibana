# @kbn/core-http-router-server-internal

Plugins register routes with `core.http.createRouter()` during setup. When the [HTTP server](/src/core/packages/http/server-internal/src/http_server.ts) starts, it reads the registered routes and installs them in Hapi.

## What reaches the handler

For a [versioned route](src/versioned_router/core_versioned_route.ts), Core selects the handler **before** validating the request. Two versions of the same path can accept different inputs.

The [request wrapper](src/request/request.ts) builds `params`, `query` and `body` from the selected schemas. An [omitted schema](src/validator.ts) gives the handler `{}` for that part, not the raw input. If validation fails, the [route](src/route.ts) skips the handler and returns a 400 unless a custom validation error handler changes the response.

Return the result of the response factory, for example `return response.ok({ body })`. The [Hapi adapter](src/response/response_adapter.ts) expects a `KibanaResponse`, not a plain object with the same fields.

## Why a handler test can pass when the route fails

`mockRouter.createKibanaRequest` from `@kbn/core-http-router-server-internal/mocks` [defaults each part to `schema.any()`](src/request/request.mock.ts). A direct handler call can therefore see a body that the registered route would omit. The [mock response factory](src/response/response.mock.ts) records calls without running the adapter. To check what a client actually sends and receives, [register the route on a test server](/src/core/packages/test-helpers/test-utils/src/setup_server.ts).

## Why this package is separate

The HTTP server calls `@kbn/router-to-openapispec`, which depends on this router implementation. Moving the router into `@kbn/core-http-server-internal` would make the HTTP server and the OpenAPI generator depend on each other.
