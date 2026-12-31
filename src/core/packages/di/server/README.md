# @kbn/core-di-server

Bind `Route` to a [route class](/examples/dependency_injection/server/route.ts), not an instance. During setup the [HTTP binding](src/modules/http.ts) copies the class's static route configuration, including getters that an object spread would miss. It resolves the handler only when a request arrives.

The wrapper exposes `Request` and `Response` in a new [scope](/src/core/packages/di/common/README.md#interim-services), awaits `handle()` and disposes the scope in `finally`. Keep services that capture the request in request scope, as in the [example registration](/examples/dependency_injection/server/index.ts). A plugin singleton could otherwise retain the first caller's identity.

For example, [ElasticsearchClient](src/modules/elasticsearch.ts) resolves to the scoped client's `asCurrentUser`. `InternalElasticsearchClient` uses Kibana's identity instead. Switching to it to fix a missing `Request` binding would change whose privileges apply.

## Entry points

- `@kbn/core-di-server`: public API.
- `@kbn/core-di-server/internal`: Core implementation.
