# @kbn/core-elasticsearch-client-server

For a user's search in a route handler, use `(await context.core).elasticsearch.client.asCurrentUser`. The [route context](/src/core/packages/elasticsearch/server-internal/src/elasticsearch_route_handler_context.ts) calls `coreStart.elasticsearch.client.asScoped(request)` on first access and caches the result for that request.

## Whose privileges apply?

[ClusterClient](src/cluster_client.ts) builds two underlying clients: one for Kibana's own work and a base for request-scoped clients. The [scoped wrapper](src/scoped_cluster_client.ts) creates its user-specific clients on first access. Don't share it between requests.

- `asCurrentUser` uses the request's identity. For a real request, authentication headers set by the authentication provider take precedence over forwarded request headers.
- `asInternalUser` still acts as Kibana, even on a scoped client. Use it for infrastructure work such as startup checks, not to fetch a user's data.
- `asSecondaryAuthUser` keeps Kibana as the primary identity and supplies the user as secondary authorization. Only use it with [APIs that support secondary authentication](/src/core/packages/elasticsearch/server/src/client/scoped_cluster_client.ts).

The [transport](src/create_transport.ts) adds execution context and runs request handlers before sending the request. If the identity is correct but results come from the wrong project, check [Cross-Project Search routing](src/cps_request_handler/README.md). Scoping to a user doesn't automatically select the active space's projects.

The [package root](index.ts) exports nothing. Core and platform tools such as the Kibana setup CLI use [`@kbn/core-elasticsearch-client-server/internal`](internal.ts). Tests can import `elasticsearchClientMock` and `createAgentStatsProviderMock` from [`@kbn/core-elasticsearch-client-server/mocks`](mocks.ts).
