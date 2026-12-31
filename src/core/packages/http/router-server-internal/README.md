# @kbn/core-http-router-server-internal

Core uses this router to register HTTP routes and validate requests.

## Why this package is separate

The HTTP server calls `@kbn/router-to-openapispec`, which depends on this router implementation. Moving the router into `@kbn/core-http-server-internal` would make the HTTP server and the OpenAPI generator depend on each other.
