# APM: Agent Context

Applies to `x-pack/solutions/observability/plugins/apm` (UI and server routes). Repo-wide rules are in the root `AGENTS.md`. Human-oriented docs are in [`dev_docs/`](./dev_docs), starting with [`readme.md`](./readme.md). This file only holds what is easy to get wrong.

Related code outside this folder:
- `x-pack/solutions/observability/plugins/apm_data_access`: index patterns, the ES client wrapper, document types and rollups.
- `x-pack/platform/packages/shared/kbn-apm-api-shared`: route definitions shared by server and client.
- `src/platform/packages/shared/kbn-synthtrace`: test data generation. APM scenarios are in `apm/test/scenarios/`.

## Commands specific to APM
- Unit tests: `node x-pack/solutions/observability/plugins/apm/scripts/test/jest [--watch] [path]`
- Type check with the observability CLI instead of scoping `scripts/type_check` by hand: `node x-pack/solutions/observability/packages/kbn-ts-type-check-oblt-cli/type_check.js`

## Routes are defined in a shared package
Endpoint, params and response type live in `@kbn/apm-api-shared` (`src/routes/<feature>/`, built with `defineRoute<Response>()`). The plugin implements the handler in `server/routes/<feature>/route.ts` with `createApmServerRoute`, taking `endpoint` and `params` from `routeDefinitions.<group>.<name>`. To add a route, define it in the shared package first. Handlers declare an explicit return type, usually the shared response type.

On the client, call routes with `callApmApi('GET /internal/apm/...', { params })` inside `useFetcher`, with route params from `useApmParams`.

## Querying Elasticsearch
- Query through `getApmEventClient(...)` and `apmEventClient.search('<unique_operation_name>', params)`, not a raw ES client.
- The event client adds a `processor.event` filter to every request unless the caller passes `skipProcessorEventFilter` (used by the unified trace, span links and infrastructure code, where unprocessed data is wanted). Data without `processor.event` (for example unprocessed OTel) therefore never shows in the APM UI. That is expected, not a bug.
- Never hard-code index names such as `traces-apm*`. Index patterns are configurable per space and come from `apm_data_access`.
- The UI reads pre-aggregated metrics (`metrics-apm.*` and the `.otel` equivalents) and falls back to raw transactions or spans only when those are missing. Pick the source with `getDocumentSources` (`apm_data_access`), `common/document_type.ts` and `common/rollup.ts` instead of querying transactions directly. See [`dev_docs/apm_queries.md`](./dev_docs/apm_queries.md).
- Two schemas exist, `ecs` and `semconv`. Read hits with `accessKnownApmEventFields` (from `apm_data_access`) and use the constants in `common/es_fields/apm.ts`; do not assume `transaction.name` or `span.name`.
- High-cardinality data can land in an overflow bucket (`_other`). See [`dev_docs/overflow_bucket_setup.md`](./dev_docs/overflow_bucket_setup.md).

## Testing
Test route behaviour with API tests: seed with Synthtrace, call the route, assert on the response. Write new ones in Scout. The existing suites are FTR API integration tests (stateful in `x-pack/solutions/observability/test/apm_api_integration/`, plus the deployment-agnostic and serverless suites); keep extending them when you change a route they already cover, and see [`dev_docs/testing.md`](./dev_docs/testing.md) for running them. Use Jest for pure logic with many cases, and end-to-end UI tests only for vital user journeys. Anything that touches data shape or privileges has to work on both stateful and serverless.

Scout (the root `AGENTS.md` prefers it over FTR for new tests):
- API specs: `test/scout/api/tests/`. UI specs: `test/scout/ui/parallel_tests/<feature>/` (parallel, one Kibana space per worker via `spaceTest`) or `test/scout/ui/tests/`. Shared fixtures and page objects: `test/scout/ui/fixtures/`.
- Follow the `scout-ui-testing` and `scout-api-testing` skills in `.agents/skills/`.
- Start the server once with `node scripts/scout.js start-server`, then run specs against it. The exact commands for stateful and serverless, and the tags to use, are in [`test/scout/README.md`](./test/scout/README.md).

## Keeping this file current
Update this file when a change would mislead an agent reading it, such as a new route-definition pattern or a change in how the event client picks data sources. Do not update it for new routes, files or directory moves, which are discoverable from the code.
