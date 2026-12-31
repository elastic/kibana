# @kbn/core-deprecations-server-internal

Kibana reports upgrade issues by domain. A plugin registers a **check** during setup, not a fixed list of issues. For example, [Data Views](/src/platform/plugins/shared/data_views/server/plugin.ts) calls `core.deprecations.registerDeprecations` to report scripted fields. Core [selects the registry](/src/core/packages/plugins/server-internal/src/plugin_context.ts) using the plugin name.

When the [browser](/src/core/packages/deprecations/browser/README.md) requests [GET /api/deprecations/](src/routes/get.ts), checks receive the [current request and scoped clients](src/deprecations_route_handler_context.ts). The [registry](src/deprecations_registry.ts) waits up to ten seconds per asynchronous check. The [factory](src/deprecations_factory.ts) turns a rejection or timeout into a `fetch_error` for that domain and keeps the other results. `deprecation.skip_deprecated_settings` filters only configuration findings whose paths match the list.

## Why this package is separate

This project depends on `@kbn/core-saved-objects-server-internal`, which already uses the public `@kbn/core-deprecations-server` contract. Merging the Deprecations service into its contract would make Deprecations and Saved Objects depend on each other.

## Why isn't a deprecated API listed?

The [post-validation handler](src/routes/post_validation_handler.ts) records deprecated route or access usage by method, path and version. The [API check](src/deprecations/api_deprecations/register_api_depercation_info.ts) matches [usage counts](/src/core/packages/usage-data/server-internal/README.md) against currently registered deprecated APIs. A declaration alone isn't enough: total calls must exceed the count already [marked as resolved](src/routes/resolve_deprecated_api.ts).

## Entry points

- `@kbn/core-deprecations-server-internal`: Core implementation.
- `@kbn/core-deprecations-server-internal/mocks`: [`deprecationsServiceMock`](mocks.ts).
