# @kbn/core-elasticsearch-server-internal

The [Kibana server](/src/core/packages/root/server-internal/src/server.ts) creates [ElasticsearchService](src/elasticsearch_service.ts) to connect to the configured cluster. The service owns the default `data` client and monitors compatibility. The [client implementation](/src/core/packages/elasticsearch/client-server/README.md) determines whose identity and routing each request uses.

## Why this package is separate

The Elasticsearch service creates clients through `client-server`, which depends on the public `server` contract. Moving the service into `server` would create a TypeScript project cycle between the service and its client.

## What happens before Kibana serves requests?

1. **Preboot** exposes `elasticsearch.hosts`, whether credentials were supplied (`username`, `password` or `serviceAccountToken`) and a client factory. Preboot clients don't use Cross-Project Search.
2. **Setup** creates the default client, supplies [HTTP agent factories](/src/core/packages/elasticsearch/client-server/src/agent_manager.ts) through `AgentManager` for connection reuse and configures [project routing](/src/core/packages/elasticsearch/client-server/src/cps_request_handler/README.md) on Serverless. Cluster information feeds [analytics](src/register_analytics_context_provider.ts) and logging.
3. **Start** [waits for a compatible connection](src/is_valid_connection.ts), checks that [inline scripting](src/is_scripting_enabled.ts) is enabled and derives [cluster capabilities](src/get_capabilities.ts). An unsupported product fails the connection check instead of leaving startup waiting.

The [node version poll](src/version_check/nodes_version.ts) runs from setup until stop. Its `esNodesCompatibility$` feeds [service status](src/status.ts) and gates [Saved Objects migrations](/src/core/packages/saved-objects/server-internal/README.md). `status$` starts as `unavailable`; incompatibility is `critical`, but a compatible cluster with version warnings is still `available`. This isn't an Elasticsearch shard health check.

Use the [start contract](/src/core/packages/elasticsearch/server/src/contracts.ts) to access the shared client. If a plugin needs `createClient` for custom settings, it owns that client's `close()` call. Stopping the service closes the default client.

The [package root](index.ts) is private to Core and platform tools such as the Kibana setup CLI. Tests can import `elasticsearchServiceMock` from [`@kbn/core-elasticsearch-server-internal/mocks`](mocks.ts).
