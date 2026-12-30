# ES|QL server plugin

Server side of the `esql` plugin: internal routes used by the ES|QL editor and a registry that lets other plugins add editor suggestions. Route registration lives in `routes/index.ts`, one file per route group.

## Internal routes

Path constants are defined in `@kbn/esql-types` (`kbn-esql-types/src/constants.ts`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/internal/esql/autocomplete/sources/{scope}` | Sources (indices, aliases, data streams) for `FROM` autocomplete; `scope` is `local` (default), `remote` or `all` |
| POST | `/internal/esql/sources/by_name` | The sources that exist among the given `names`, for validation; with `scope` `local` (default), names on remote clusters are not looked up |
| GET | `/internal/esql/autocomplete/join/indices` | Lookup indices for `JOIN` autocomplete; includes remote indices when `remoteClusters` is passed |
| GET | `/internal/esql/autocomplete/timeseries/indices` | Index suggestions for time series (`TS`) queries |
| GET | `/internal/esql/autocomplete/inference_endpoints/{taskType}` | Inference endpoints for a task type |
| POST | `/internal/esql/get_timefield` | Time field of the source a query reads from |
| POST | `/internal/esql/source_info` | Columns of a query (`DESCRIBE`) and, when asked for, its time field (`includeTimeField`) and the columns of its source command alone (`includeDataset`) |
| GET | `/internal/esql/datasets` | Available datasets |
| GET | `/internal/esql/views` | List ES\|QL views |
| GET, PUT, DELETE | `/internal/esql/views/{name}` | Read, create or update, and delete a view |
| POST | `/internal/esql/views/_bulk_delete` | Delete several views |
| POST | `/internal/esql/lookup_index/create/{indexName}` | Create a lookup index |
| POST | `/internal/esql/lookup_index/update/{indexName}` | Update a lookup index with bulk operations |
| POST | `/internal/esql/lookup_index/recreate/{indexName}` | Recreate a lookup index |
| PUT | `/internal/esql/lookup_index/update_mappings/{indexName}` | Update a lookup index's mappings |
| GET | `/internal/esql/lookup_index/privileges` | Lookup index privileges of the current user |
| POST | `/internal/esql/nl_to_esql` | Generate ES\|QL from natural language (requires the inference plugin) |
| POST | `/internal/esql/suggest_fix` | Suggest a fix for a query error (requires the inference plugin) |
| POST | `/internal/esql/explain_error` | Explain a query error (requires the inference plugin) |
| POST | `/internal/esql/optimize_query` | Suggest an optimized query (requires the inference plugin) |
| GET | `/internal/esql/ai_availability` | Whether the current user can use the editor's AI features: `{ available }`. Resolves the connector the AI routes would use. False without the inference plugin, without a connector or when it can't be read, and, for an inference endpoint, without the `monitor_inference` cluster privilege. True for a stack connector, and when the privilege can't be checked |
| GET | `/internal/esql_registry/extensions/{solutionId}/{query}` | Registered extensions that match a query's index pattern |

## NL to ES|QL and suggest fix

`nl_to_esql` and `suggest_fix` generate queries with `generateEsql` from `@kbn/agent-builder-genai-utils`. Their response types are in `@kbn/esql-types` (`src/nl_to_esql_types.ts`).

**Responses.** A 200 does not always carry a usable query:
- `nl_to_esql` answers `{ content, status, pipeline: { attempts } }`. `content` is the query, missing when none was generated. `status` is `valid`, `invalid` (the last validation failed) or `no_query`. `attempts` counts the generations.
- With `isCompletion` and a current query, `nl_to_esql` answers `{ content, replacesNext }` instead.
- `suggest_fix` answers `{ content }`.

**Errors.** Every error body has `attributes.code`, an `NlToEsqlCode`:
- 503 `inference_unavailable`, without the inference plugin;
- 400 `no_ai_connector`, without a connector. The editor recognizes this code;
- 403 for a license error, including one that `generateEsql` wrapped, and 500 for anything else. Both add `attributes.stage`, the step the request failed in.

**Logs.** Every request writes one record on the `plugins.esql` logger. Its meta holds no instruction, query or error text:
- `event.action: esql_nl_request`, `event.outcome` (`success` only for the code `ok`, `unknown` when aborted), `event.duration` in nanoseconds, `http.response.status_code`, and `error.type` for failures;
- `labels.esql_nl_route`, `esql_nl_mode`, `esql_nl_code`, `esql_nl_stage` and `esql_nl_current_query_has_source`, plus `esql_nl_status` and `esql_nl_attempts` for full generation.

A failure is the `ES|QL <action> failed: <message>` line at error level. Everything else is `ES|QL <action> <code>` at info. That includes a request the user stopped, which is recorded as `aborted`, even when generation finished.

## Extensions registry

Plugins register extensions on the server so the editor can offer context-aware suggestions. Two kinds are supported:

- **Recommended queries**: suggested after `FROM <index_pattern>`, as starting points for the selected data source.
- **Recommended fields**: field suggestions for the active index pattern.

Matching handles exact index names (`logs-2023-10-01`) and wildcard patterns (`logs*`). A query registered for `logs*` is suggested for `FROM logs-2024-01-15`. Only indices that exist in the instance are returned.

Extensions are solution-specific. They are registered under a solution id (`es`, `oblt`, `security`, `vectordb`, ...; the `KibanaProject` values) and shown only inside that solution. Extensions registered under `classic` are shown everywhere.

### Registering extensions

Add `esql` to your plugin's dependencies in `kibana.jsonc`, then use the registry from the setup contract:

```typescript
import type { Plugin, CoreSetup } from '@kbn/core/server';
import type { PluginSetup as ESQLSetup } from '@kbn/esql/server';

interface SetupDeps {
  esql: ESQLSetup;
}

export class MyPlugin implements Plugin<void, void, SetupDeps> {
  public setup(core: CoreSetup, { esql }: SetupDeps) {
    const registry = esql.getExtensionsRegistry();
    const solutionId = 'oblt';

    registry.setRecommendedQueries(
      [{ name: 'Logs count by log level', query: 'from logs* | STATS count(*) by log_level' }],
      solutionId
    );

    registry.setRecommendedFields(
      [
        { name: 'log_level', pattern: 'logs*' }, // any index starting with logs
        { name: 'host.ip', pattern: 'logs-apache_error' }, // this index only
      ],
      solutionId
    );

    // Remove queries registered earlier
    registry.unsetRecommendedQueries(
      [{ name: 'Logs count by log level', query: 'from logs* | STATS count(*) by log_level' }],
      solutionId
    );
  }

  public start() {}
}
```
