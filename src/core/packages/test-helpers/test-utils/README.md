# @kbn/core-test-helpers-test-utils

Use [`setupServer()`](src/setup_server.ts) to test a route through Kibana's HTTP server without starting Elasticsearch. The router and request context container are real, but the clients on `context.core` are mocks. For example, stub `handlerContext.savedObjects.client` to control what a route reads.

The helper has already run preboot and setup. Register routes before `await server.start()`, send requests to `server.listener`, then `await server.stop()` in teardown. When testing which saved objects a route exposes, the [type fixtures](src/create_hidden_type_variants.ts) let you vary `hidden` and `hiddenFromHttpApis` independently.

## Comparing saved object types

The [Saved Objects check](/packages/kbn-check-saved-objects-cli/src/snapshots/take_snapshot.ts) imports `@kbn/core-test-helpers-test-utils/so_type_serializer` directly so it can snapshot type definitions without loading the server fixtures. It records [migration details](src/extract_migration_info.ts) and a [hash](src/get_migration_hash.ts), not migrated documents.

Keep empty mappings such as `properties: {}` when [flattening mappings](src/flatten_mappings.ts). Dropping them changes the mapping the check reconstructs from the snapshot.
