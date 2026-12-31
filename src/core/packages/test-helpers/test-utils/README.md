# @kbn/core-test-helpers-test-utils

Use [`setupServer()`](src/setup_server.ts) to test a route through Kibana's HTTP server without starting Elasticsearch. The router and request context container are real, but the clients on `context.core` are mocks. For example, stub `handlerContext.savedObjects.client` to control what a route reads.

The helper has already run preboot and setup. Register routes before `await server.start()`, send requests to `server.listener`, then `await server.stop()` in teardown. When testing which saved objects a route exposes, the [type fixtures](src/create_hidden_type_variants.ts) let you vary `hidden` and `hiddenFromHttpApis` independently.
