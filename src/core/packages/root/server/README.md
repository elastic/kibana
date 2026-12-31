# @kbn/core-root-server

[`bootstrap`](src/bootstrap.ts) loads raw configuration, handles process signals and drives [Root](src/root/index.ts). Root configures logging and delegates the service lifecycle to [Server](src/server.ts). Keep process exit and reload handling here, outside individual services.

## Listening is not readiness

1. **Preboot.** Core discovers plugins and sets up the [preboot HTTP server](/src/core/packages/http/server-internal/README.md). With listening enabled, it serves [event loop history and 503 responses](/src/core/packages/core/server/integration_tests/root/preboot_http_server.test.ts) even when `core.lifecycle.disablePreboot` is `true`. If a preboot plugin holds setup, `bootstrap` can send `SERVER_LISTENING` to the parent process before standard setup. It waits for the hold to clear and reloads configuration if requested.
2. **Setup.** Core validates configuration and assembles the service contracts that [standard plugins](/src/core/packages/plugins/server-internal/README.md) use to register routes and saved object types.
3. **Start.** Core waits for [Elasticsearch](/src/core/packages/elasticsearch/server-internal/README.md) and starts Saved Objects before starting standard plugins. Only then does HTTP replace the preboot listener with the main one. A reachable port during migrations doesn't mean plugin routes are available.

[`/api/ready`](/src/core/packages/status/server/src/routes/ready.ts) tracks the server lifecycle, not dependency health. Server marks itself ready after HTTP starts and clears the flag as shutdown begins. If Elasticsearch goes down in between, [readiness can stay green while `/api/status` returns 503](/src/core/packages/core/server/integration_tests/root/ready_api.test.ts).

Shutdown order matters too. Server stops HTTP while Saved Objects and Elasticsearch can still serve in-flight requests. It stops PubSub dispatch before tearing down plugin consumers. Root keeps logging alive through server shutdown, then unsubscribes from configuration updates and closes the logging system.

[`@kbn/core-root-server/internal`](internal.ts) exposes `bootstrap`, `Root`, `Server` and `registerServiceConfig` to Core and its tooling. The package root has no public exports.
