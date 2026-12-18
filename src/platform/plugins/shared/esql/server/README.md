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
| GET | `/internal/esql_registry/extensions/{solutionId}/{query}` | Registered extensions that match a query's index pattern |

The sources route supports browser caching when the client sends a `user-hash` header. Successful responses include an ETag, `Vary: accept-encoding, user-hash`, and `Cache-Control: private, max-age=15, stale-while-revalidate=45`. Matching `If-None-Match` requests return 304 after fetching the current sources. Requests without a user hash, errors, and aborted requests do not receive cache headers. Scope and project routing are part of the URL and therefore the browser cache key.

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
