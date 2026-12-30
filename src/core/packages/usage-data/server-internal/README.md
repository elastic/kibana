# @kbn/core-usage-data-server-internal

[CoreUsageDataService](src/core_usage_data_service.ts) combines API usage counts with configuration, [process memory samples](/src/core/packages/metrics/server-internal/README.md) and Saved Objects index statistics. The [Kibana usage collection plugin](/src/platform/plugins/private/kibana_usage_collection/server/plugin.ts) registers counter and deprecated API usage callbacks during setup. Its [Core collector](/src/platform/plugins/private/kibana_usage_collection/server/collectors/core/core_usage_collector.ts) reads the result at collection time.

## Why this package is separate

This service depends on `base-server-internal`, which itself depends on the public `server` contract. Moving the implementation into `server` would make those two TypeScript projects depend on each other.

## Where does a count come from?

The [stats client](src/core_usage_stats_client.ts) batches aggregate counts in a hidden, namespace-agnostic [saved object](src/saved_objects/core_usage_stats.ts). The client exists during setup but its repository waits for Saved Objects to start. A timer, the buffer limit or `getUsageStats()` triggers a flush. Neither an increment nor a stats read waits for the batch write to finish.

Counts by saved object type and [deprecated API](/src/core/packages/deprecations/server-internal/README.md#why-isnt-a-deprecated-api-listed) go through a separate usage counter. Until the plugin registers its callbacks, this counter ignores increments and the deprecated API fetch returns an empty list. Aggregate counts are still buffered.

Index counts come directly from Elasticsearch. `docsCount` counts Lucene documents, including nested documents. Use `savedObjectsDocsCount` from `_count` for the number of saved objects.

## Configuration values

The separate [config collector](/src/platform/plugins/private/kibana_usage_collection/server/collectors/config_usage/register_config_usage_collector.ts) reads non-default settings. Unmarked strings are redacted; numbers, booleans and arrays of those primitives can be reported. Explicitly unsafe values and arrays of objects stay redacted.

## Entry points

- `@kbn/core-usage-data-server-internal`: Core implementation.
- `@kbn/core-usage-data-server-internal/mocks`: [`coreUsageDataServiceMock` and `coreUsageStatsClientMock`](mocks.ts).
