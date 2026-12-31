# @kbn/core-status-server

Kibana can be ready to receive traffic even when a plugin is unavailable. Readiness, Core health and overall status answer different questions.

## How a failure propagates

[StatusService](src/status_service.ts) combines Elasticsearch, [Saved Objects](/src/core/packages/saved-objects/server-internal/src/status.ts) and HTTP rate limiter status. By default, a [plugin inherits](src/plugins_status.ts) the most severe level among Core services and its dependencies. If Elasticsearch becomes unavailable, many plugins may be affected without reporting independent failures. The [summary](src/get_summary_status.ts) distinguishes reported failures from inherited ones.

During setup, [`core.status.set(status$)`](src/contracts.ts) **replaces** the inherited status. To include an external dependency without losing inherited failures, combine its health with `core.status.derivedStatus$`. Don't use `overall$` as an input: it includes your plugin. If the custom stream hasn't emitted within 30 seconds of start, the plugin reports `unavailable` until it emits.

## Which endpoint should I check?

- [GET /api/ready](src/routes/ready.ts) reads the server's readiness flag. It returns 200 when ready and 503 otherwise.
- [GET /api/status](src/routes/status.ts) returns 503 when **Core** is `unavailable` or worse. A plugin failure alone can change the full response's overall level while HTTP stays 200. The full response includes plugin details and the latest [ops metrics](/src/core/packages/metrics/server-internal/README.md).

With [default settings](src/status_config.ts), unauthenticated callers and callers without a verified `monitor` cluster privilege see only the **Core** level in `status.overall.level`. During [preboot](src/routes/status_preboot.ts), the status endpoint always returns 503 and `unavailable`.

## Entry points

- `@kbn/core-status-server`: public status types and `ServiceStatusLevels`.
- `@kbn/core-status-server/internal`: Core implementation.
- `@kbn/core-status-server/mocks`: [`statusServiceMock`](mocks.ts).
