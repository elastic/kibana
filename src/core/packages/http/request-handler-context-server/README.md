# @kbn/core-http-request-handler-context-server

In a route handler, `await context.core` gives you [Core services for this request](src/request_handler_context.ts). For example, use `(await context.core).elasticsearch.client.asCurrentUser` for a search on the caller's behalf. Don't keep that client for later requests.

The [context container](/src/core/packages/http/server-internal/src/context/context_container.ts) resolves providers. Within the result, [CoreRouteHandlerContext](src/core_route_handler_context.ts) creates each service context on first access and reuses it. Reading UI Settings also uses the request's Saved Objects context.

[Preboot](src/preboot_core_route_handler_context.ts) only provides a UI Settings defaults client. A handler that needs saved values or the caller's Elasticsearch client belongs on the main server.

The [package root](index.ts) exports the handler context types. Core imports both implementations from [`/internal`](internal.ts).
