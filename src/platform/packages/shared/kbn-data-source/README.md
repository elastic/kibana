# @kbn/data-source

A uniform abstraction over data sources in Kibana — DSL (index-pattern-backed) and ES|QL — so that consumers like Discover, Lens, and Dashboards share a single code path for rendering, filtering, and identifying data.

There is no in-tree consumer of this package yet. Discover will be the first.

## The problem

`DataView` does three jobs: identity, index schema (`_field_caps`), and result-column metadata. ES|QL does not use `_field_caps` for schema; it uses a `DESCRIBE` / `source_info` request against the query. That mismatch used to be papered over with adhoc DataViews, a parallel result-column structure, and scattered `if (isEsqlMode)` branches across the codebase.

## The abstraction

```
Consumers ──→ DataSource ──┬──→ DataViewSource ──→ DataView
                            └──→ EsqlSource
```

`DataSource` is the contract every consumer depends on. Two implementations:

- **`DataViewSource`** — thin wrapper around an existing `DataView`. Used for DSL. Every property delegates directly to the underlying DataView; consumers that need DSL-specific features (runtime fields, scripted fields, `searchSource`) call `getDataView()`.
- **`EsqlSource`** — built from the ES|QL query. No DataView underneath, no `_field_caps` call. Schema comes from `getESQLSourceInfo` (`DESCRIBE`) or from caller-supplied `resultColumns`.

Both implementations satisfy `DataViewBase` from `@kbn/es-query`, so filter utilities (`buildEsQuery`, `getDisplayValueFromFilter`, `filter_matches_index`) accept a `DataSource` directly.

## Two identities (ES|QL)

`EsqlSource` has two keys. Do not use one where the other is required.

| Key | Shape | Changes when | Use for |
| --- | --- | --- | --- |
| `id` | `esql-{sha256(trimmed query, projectRouting, esqlVariables, timeFieldName)}` | Query, routing, control values, or time field | Schema / columns, cache keys |
| `datasetId` | `sha256(esql-{FROM}-{projectRouting}-{timeField})` | FROM target, time field, or CPS project | Same-dataset checks (`isSameDataset`), filter `meta.index`, Lens layer `index`; equals the id of the dataset's DataView shim and of the legacy ad-hoc DataView |

`SORT` / `WHERE` / `EVAL` keep the same `datasetId` and a different `id`. Classic and mixed switches compare `id` via `isSameDataset`.

The `esql-` prefix sits outside the hash so `DataSourceService` can discriminate ES|QL ids without inspecting the registry.

## Key design rules

1. `Column` is the minimum union both implementations can provide. It intentionally excludes `searchable`, `aggregatable`, `runtimeField`, etc. — DSL consumers that need those narrow to `DataViewSource` and call `getDataView()`.
2. `isTimeBased()`: `EsqlSource` returns `!!timeFieldName` and must not introspect columns. `DataViewSource` delegates to `DataView.isTimeBased()`.
3. `EsqlSource` must never call `_field_caps`.
4. `serialize()` returns identity only. Columns are runtime state — rehydration re-derives them from the query result (ES|QL) or DataView refresh (DSL).

## Usage

```ts
import {
  EsqlSource,
  DataViewSource,
  DataSourceService,
  isSameDataset,
} from '@kbn/data-source';

// ES|QL — http resolves the schema (DESCRIBE) and the time field in one request
const source = await EsqlSource.create({
  query: 'FROM logs-* | LIMIT 10',
  http,
  timeRange,                // optional, for ?_tstart / ?_tend
  esqlVariables,            // optional, control variables
  projectRouting,           // optional, isolates ids per CPS project
});

// Skip schema discovery when columns are already known (tests, post-fetch)
const fromResult = await EsqlSource.create({
  query: 'FROM logs-* | LIMIT 10',
  resultColumns: datatableColumns,
  timeFieldName: '@timestamp',
});

// Same query instance, updated columns after a real fetch (does not change id)
const withFetchColumns = source.withColumns(datatableColumns);

isSameDataset(source, withFetchColumns); // true (same FROM + time field + project)
source.id === withFetchColumns.id;       // true
source.datasetId;                        // id of the dataset's DataView shim

// DSL — thin wrapper around an existing DataView
const dslSource = new DataViewSource(dataView);

const col = source.getColumn('host.name');  // Column | undefined
const all = source.getColumns();            // readonly Column[]

if (dslSource instanceof DataViewSource) {
  const field = dslSource.getDataView().getFieldByName('host.name');
}
```

`EsqlSource.create` caches instances by query + routing + time field. The first successful create for a key wins, including columns; later `create` calls return that instance. A failed `source_info` lookup still returns an empty-column instance to the caller but is not cached, so the next create can retry. Use `withColumns` to replace columns.

With `http`, `create` sends one `source_info` request for the schema and the time field. Pass `includeDataset: true` when the fields of the queried dataset are needed too (`getFilterableFields`, `toFilterableSource`): they then come in that same request instead of in a second one. Schemas and instances are cached for 10 minutes, so new fields show up without a reload. The time field of a source is kept until the page reloads.

## `DataSourceService`

A registry that resolves any data-source id to a `DataSource`, replacing direct `dataViewsService.get(id)` calls in cross-cutting consumers (filter pills, etc.).

```ts
const service = new DataSourceService(dataViewsService);

// Registration is consumer-owned
service.registerEsqlSource(esqlSource);      // call after each fetch
service.unregisterEsqlSource(esqlSource.id); // call on teardown

// Polymorphic lookup — works for both DSL and ES|QL ids
const source = await service.get(someId);
```

Unregistered `esql-*` ids return `undefined` (no fallback to `dataViews.get`).

## `cache_adapter`

A transitional shim that registers an `EsqlSource` as a DataView in the `dataViewsService` cache, so consumers that haven't yet migrated to `DataSourceService` keep working (`dataViews.get(esql-*)`).

- one DataView per dataset (FROM target, time field, project routing), shared by every query on it
- fields come from `getFilterableFields()` (the `DESCRIBE` schema of the source command), so filters and KQL see the FROM target's fields rather than the query's result columns
- `skipFetchFields: true` — never calls `_field_caps`
- injects the time field if it is missing from the schema, so `DataView.isTimeBased()` stays true

Delete once all such consumers migrate to `DataSourceService.get()`.

## Serialization

`serialize()` returns identity only — no columns, no fields:

```ts
// ES|QL
{ kind: 'esql', id, title, timeFieldName, references }

// DSL
{ kind: 'index-pattern', id, references }
```

Columns are always re-derived at runtime. No saved-object migration is needed.
