# Entity Inventory

Server plugin for the Observability entity inventory. It serves inventory lists, and later details, for registered entity types straight from raw telemetry, using queries generated from the entity definitions held by the entity store (`entityStore` plugin).

The plugin is disabled by default. To enable it, add the following to `kibana.yml`:

```yaml
xpack.entityInventory.enabled: true
```

## Routes

The routes exist only when the plugin is enabled. All are internal: send `x-elastic-internal-origin: kibana`, and `kbn-xsrf` on `POST`.

### `GET /internal/entity_inventory/types`

No body and no parameters. It returns one entry per registered definition that has a `dynamic` block, whoever registered it, so the entity store's built-in `host` is listed beside this plugin's own types. `suggestedFilters` lists the columns the definition offers as dropdown filters, in display order, and is empty when it suggests none. Example response for `k8s.deployment`:

```json
{
  "types": [
    {
      "type": "k8s.deployment",
      "name": "K8s Deployment",
      "description": "A Kubernetes deployment, identified by namespace/name. Read from the Elastic Agent Kubernetes integration (state_deployment) and the OpenTelemetry k8sclusterreceiver. The same namespace/name in two clusters is one entity; the cluster is shown as a column.",
      "identityFields": ["kubernetes.namespace", "kubernetes.deployment.name"],
      "columns": [
        { "name": "entity.id", "kind": "id", "label": "ID" },
        { "name": "kubernetes.namespace", "kind": "identity", "label": "Namespace" },
        { "name": "kubernetes.deployment.name", "kind": "identity", "label": "Deployment" },
        { "name": "k8s.cluster.name", "kind": "attribute", "label": "Cluster" },
        { "name": "k8s.deployment.paused", "kind": "attribute", "label": "Paused" },
        { "name": "k8s.deployment.label.app", "kind": "attribute", "label": "App" },
        { "name": "k8s.deployment.uid", "kind": "attribute", "label": "UID" },
        { "name": "k8s.deployment.available", "kind": "metric", "agg": "last", "unit": "count" },
        { "name": "k8s.deployment.desired", "kind": "metric", "agg": "last", "unit": "count" },
        { "name": "k8s.container.restarts", "kind": "metric", "agg": "max", "unit": "count" },
        { "name": "last_seen", "kind": "last_seen", "label": "Last seen" }
      ],
      "suggestedFilters": ["k8s.cluster.name", "kubernetes.namespace"],
      "sources": [
        {
          "indexPattern": "metrics-kubernetes.state_deployment-*",
          "filter": "metricset.name == \"state_deployment\""
        },
        { "indexPattern": "metrics-k8sclusterreceiver.otel-*" }
      ],
      "defaultColumns": ["kubernetes.deployment.name", "kubernetes.namespace", "k8s.cluster.name", "k8s.deployment.available", "last_seen"]
    }
  ]
}
```

A column's optional `label` is its user-facing text. It comes from the definition's `dynamic.displayLabels` (a list of `{ name, label }`, where `name` is an identity field or an attribute), with built-in defaults for `entity.id` ("ID") and `last_seen` ("Last seen"). A column with no label is shown by its `name`. Only this route returns labels; the `_list` response columns stay `{ name, kind }`.

`defaultColumns` comes from the definition's `dynamic` block as declared: the columns visible by default, in display order, which may include `last_seen`. The route fills in no default and leaves the field out when the definition does, so the app can tell a type without it and show every column. The first column leads the row and names the entity; when it has no value for an entity, the app falls back to the first non-null identity field. The app does not read the field yet.

### `POST /internal/entity_inventory/entities/{type}/_list`

Returns one row per entity of `type` seen in the window, merged across the type's sources, newest `last_seen` first.

Body, strict (an unknown key such as `documentFilter` is a 400):

| key          |          |                                                                                  |
| ------------ | -------- | -------------------------------------------------------------------------------- |
| `from`, `to` | required | ISO 8601 instants with `Z` or a numeric offset; `from` must be earlier than `to` |
| `limit`      | optional | integer 1–9,999, default 9,999                                                   |

Response:

| key | |
| --- | --- |
| `columns` | `{ name, kind }` in column order: `entity.id`, the identity fields, the attributes in source order, the metrics in the order the definition declares them, `last_seen`. A metric column carries its `agg` and, when declared, its `unit`. Metric order never follows plan order: a source's filtered metrics run in their own plans, after its unfiltered ones. The same names and kinds the `types` route returns for the type, without its labels. No Elasticsearch type: values arrive with their JSON type and `kind` marks `last_seen` as the date. |
| `rows` | At most `limit`, ordered by `last_seen` descending, ties by `entity.id`. Every row carries every column, null where no source produced a value. |
| `provenance` | For each returned row's `entity.id`, the index pattern that supplied each attribute and metric value. Every plan of a source carries the same pattern, so it names the source, not which of its plans (`TS`, `FROM`, a metric filter group). |
| `truncated` | True only when the row limit left rows out: a plan was cut (returned `limit + 1` rows), or the merge holds more than `limit` rows. A failed or partial plan does not set it, since narrowing the request would not fix it. There is no `total`. |
| `queries` | One entry per plan query sent, in plan order: `indexPattern`, `engine` (`TS` or `FROM`), `esql`, `params`, `rowCount`, `isPartial`, `error`, and Elasticsearch's execution metadata: `took`, `documentsFound`, `valuesLoaded`, `rowsEmitted`, `cpuNanos`, `driverNanos`, `bytesRead`, `shards`. A failed query has null metadata and `rowCount` 0. `error` is null unless the query's rows were lost; a partial result keeps its rows and leaves it null. |
| `probes` | One entry per distinct source pattern: `indexPattern`, `esql`, `params`, `hasTimeSeries` (time-series data found, so the `TS` plan runs), `hasNonTimeSeries` (other data found and `@timestamp` mapped, so the `FROM` plan runs), `unmappedFields` (the kept fields, `@timestamp` included, that no readable index maps), `isPartial`, `error` and the same execution metadata as `queries`; a probe that threw has null metadata. The three findings are null when the probe failed, and `error` is null unless it failed. |
| `timings` | Server phases in fractional milliseconds: `definitionMs`, `planningMs` (probes and query generation), `probesMs` (part of `planningMs`), `queriesMs`, `processingMs` and `totalMs`, their sum. |
| `unavailableColumns` | `{ column, indexPattern, field }`, one per attribute or metric column whose field no index behind that source's pattern maps; its value is null. A metric the plan's engine cannot compute is in `unsupportedMetrics` only, even when another column reads the same unmapped field. |
| `unsupportedMetrics` | `{ indexPattern, engine, column, field, agg }` for a metric the plan engine cannot compute (e.g. a rate under `FROM`); omitted from that plan's STATS. The app lists these in the section-header warning tip, after the source problems. |

Anything about one source degrades the result and never fails the request. A lost probe or query carries `error: { kind, status, reason }`, never a stack: `kind` is `failed` (Elasticsearch answered with an error or did not answer; always the kind of a probe's error) or `unusable` (the response was read and its rows dropped). `status` is the Elasticsearch HTTP status of a `failed` error, null when there was no response, and always null for `unusable`. `reason` is the Elasticsearch error type and reason, or the executor's explanation. A failed query has no response to judge, so a query is never both.

- A probe that finds no row behind its pattern: none of the source's plans run, and nothing is an error; the probe shows `hasTimeSeries` and `hasNonTimeSeries` false.
- A probe whose `unmappedFields` leave no identity composition fully mapped: none of the source's plans run, and nothing is an error, since no query could form an identity.
- A probe that fails, which includes any partial response: none of the source's plans run, and the probe carries the error.
- A plan query that fails: the other plans still return rows, and the query carries the error.
- A plan whose response is partial (`is_partial`, some shards or clusters did not answer): its rows are kept and `isPartial` is true. `error` stays null unless the plan is also unusable, which drops its rows.
- A plan that reads nothing usable, because no readable index behind its pattern maps `@timestamp` (an index removed since the probe) or its identity fields are unmapped (an identity mapped only in the pattern's non-time-series indices, for a `TS` plan, or a mapping changed since the probe): the plan's rows are dropped and its query carries an `unusable` error. A user who can read none of the source indices gets `rows: []`, no query, no error and `truncated: false`.

A metric column of a row is null when no source produced a value for that entity. A null is not an error and sets no `error` on a probe or query. The response tells the reasons apart:

| reason                                                                                                                                                                                                                                   | where it shows                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| No index behind the source's pattern maps the metric's field.                                                                                                                                                                            | `unavailableColumns`                                                                                              |
| The metric's `agg` is `sum_rate`, `max_rate`, `avg_rate` or `min_rate`, and the source has a `FROM` plan. These aggregations run only under `TS`, so the `FROM` plan leaves them out.                                                          | `unsupportedMetrics` with `engine` `FROM`; not `unavailableColumns` |
| The same four aggregations have a `TS` plan, but the entity has fewer than two samples of one series in the window. They compute a rate between samples of the same series, so a series with a single sample in the window adds nothing. | Nowhere: the `TS` plan ran and returned the row                                                                   |
| The entity has no document with a value for the field in the window (`LAST` and the other aggregations skip null values).                                                                                                                | Nowhere                                                                                                           |

The last two rows leave no trace in the response, so a null there is only explained by the window: widening it, or a collection interval shorter than the window, changes it.

Errors that fail the request:

| request                                                               | status |
| --------------------------------------------------------------------- | ------ |
| The type has no entity definition, or has no `dynamic` block          | 404    |
| `type` is not a valid type name                                       | 400    |
| `from` or `to` is missing or not an ISO 8601 instant, or `from >= to` | 400    |
| `limit` is not an integer in 1–9,999                                  | 400    |
| An unknown body key                                                   | 400    |
| The definition cannot be turned into queries                          | 400    |

The route does not cap the window length: it checks only that `from` and `to` are instants and that `from` is earlier than `to`. The limit lives in the UI, which clamps its picker to `ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS` (3 days, `entity_inventory_app/public/application/constants.ts`). A direct caller is therefore unbounded — `{"from":"1970-01-01T00:00:00Z","to":"2200-01-01T00:00:00Z"}` is a valid request — which is acceptable while the route is internal and both plugins are off by default.

### `POST /internal/entity_inventory/entities/{type}/_plan`

Lets a caller, such as a benchmark, run the inventory's generated queries itself: it plans the request exactly as `_list` does, probes included, and returns the probes and the list queries `_list` would send for the same request, without running the list queries. Planning and the request body are shared with `_list`, so the queries are the ones `_list` sends.

Body: the same as `_list` (`from`, `to`, `limit`, strict).

Response:

| key | |
| --- | --- |
| `probes` | One entry per distinct source pattern, in source order: `indexPattern`, `request`, `hasTimeSeries`, `hasNonTimeSeries`, `unmappedFields` and `error`, as on a `_list` probe. |
| `queries` | One entry per plan query `_list` would send, in plan order: `indexPattern`, `engine` (`TS` or `FROM`) and `request`. Only the plans the probes allow, as in `_list`. |

Each `request` is the body to send to Elasticsearch's `POST /_query` unchanged: `query`, `params` (the named parameters, never interpolated) and `include_execution_metadata: true`. A probe that fails carries its `error` and never fails the request. The request errors and their statuses are those of `_list`.

### `POST /internal/entity_inventory/filters/_values`

Returns the distinct values a dropdown can offer for one attribute, merged across the sources of the types in scope, narrowed by the other dropdowns and by the time range.

Body, strict (an unknown key such as `documentFilter` is a 400):

| key          |          |                                                                                                                                                                                                                                                                                               |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attribute`  | required | The column to list: an attribute or identity field, 1 to 512 characters, that at least one type in `types` lists in its `suggestedFilters`                                                                                                                                                    |
| `types`      | required | 1 to 32 type ids. A type that does not suggest the attribute is left out                                                                                                                                                                                                                      |
| `filters`    | optional | The other dropdowns' selections: column name to the values selected, as the response shows them (value labels applied). At most 16 columns and 100 values each. A source reads each column from the field it declares for it, and a label is matched against every raw value that reads as it |
| `selected`   | optional | The values currently selected in this dropdown, at most 100                                                                                                                                                                                                                                   |
| `from`, `to` | required | As in `_list`                                                                                                                                                                                                                                                                                 |
| `limit`      | optional | integer 1–9,999, default 9,999                                                                                                                                                                                                                                                                |

Response:

| key | |
| --- | --- |
| `values` | The distinct values, sorted, with value labels applied, at most `limit`. A value that is empty or longer than 256 characters is not offered, because the route could not take it back as a selection |
| `invalidSelections` | The `selected` values that are not in `values`: no longer offered, or cut by `limit` (then `truncated` is true). Every selected value is in one of the two lists |
| `truncated` | True only when `limit` left values out |
| `errors` | `{ indexPattern, status, reason }` per source problem, never a stack; unlike `_list`, the errors of this route are a top-level list. A source whose probe or query failed, whose pattern has nothing readable holding a document with a mapped `@timestamp` (`noReadableIndex`: from the probe, or from the query when an index went away after the probe), or whose answer is partial is listed and never fails the request. `status` is the Elasticsearch HTTP status, null when there was no response or no request failed |

How it runs: one values query per source plan that can contribute, run concurrently. A source that declares no field for the attribute is neither probed nor queried. The value labels, the selections and the length filter are part of the query, and the values go in as named parameters, never as text. The values come from the documents of the window, not from entities, so a value that only a hidden duplicate of an entity carries is still offered.

Errors that fail the request:

| request                                                                                 | status |
| --------------------------------------------------------------------------------------- | ------ |
| No type in `types` suggests `attribute`                                                 | 400    |
| A type has no entity definition, or has no `dynamic` block                              | 404    |
| A body key is missing or invalid, `from >= to`, or `limit` is not an integer in 1–9,999 | 400    |
| An unknown body key                                                                     | 400    |
| The definition cannot be turned into queries                                            | 400    |

### Access control (interim)

Kibana checks no privilege on the inventory routes: they declare `INTERIM_AUTHZ` (`server/routes/interim_authz.ts`), which is `AuthzDisabled.delegateToESClient`. Every probe and plan query runs with the request-scoped Elasticsearch client, so Elasticsearch enforces the user's index privileges: an index the user cannot read is left out like one that does not exist, and a source with none readable runs no query. This is acceptable for now because the routes are internal and the plugin is off by default. `types` reads definitions, not indices, so any authenticated user gets the same types. [elastic/observability-dev#6244](https://github.com/elastic/observability-dev/issues/6244) replaces this with the inventory's privilege model.

Errors thrown by the inventory service reach clients through `server/routes/create_server_route.ts`: `InventoryTypeNotFoundError` becomes 404, `InventoryRequestError` and `InventoryTypeDefinitionError` become 400, each with the error message only. Any other error is rethrown unchanged.

The UI is the separate `entityInventoryApp` plugin (`x-pack/solutions/observability/plugins/entity_inventory_app`), disabled by default via `xpack.entityInventoryApp.enabled`. It still runs on static fixtures (`public/inventory_api/fixture_client.ts`) and does not call these routes yet.

## Registered definitions

`server/definitions/` holds the definitions this plugin registers with the entity store during its
own `setup()`, grouped by family (`kubernetes/` today). `ENTITY_DEFINITIONS` is the whole list, and
each one carries `managedBy: { kind: 'plugin', id: 'entityInventory' }`. The registry validates a
definition when it is registered: one it rejects is logged and skipped, and Kibana keeps starting.
It logs the types it registered at debug, or the rejected ones as an error. At start it logs the
names of every definition the store holds, its own and the built-ins.

Registered today:

| type             | identified by                                                                                                                                                                      | sources                                                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `k8s.deployment` | `<namespace>/<name>` (`kubernetes.namespace`, `kubernetes.deployment.name`; the ECS<->OTel alias layer resolves them on the OTel stream), cluster as the `k8s.cluster.name` column | `metrics-kubernetes.state_deployment-*` filtered to `state_deployment` (available/desired `last`), `metrics-k8sclusterreceiver.otel-*` (available/desired `last`, restarts `max`, a gauge) |

The same namespace and name in two clusters is one `k8s.deployment` entity today.

The definitions under `server/inventory/__fixtures__/` are test-only and stay that way; nothing
registers them.

## Query generation

`server/inventory/generator/` turns a definition that carries a `dynamic` block into ES|QL. It is a pure function of the definition, the request and the probe result for each source's pattern: no Elasticsearch calls, so the same inputs always give the same text, and the tests are snapshots. The design and the reasons behind each rule are in the Observability design doc "Entity inventory query generation" (`docs/infra-inventory/design/` in `elastic/observability-dev`); this section is the map.

| module                      | does                                                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dynamic.ts`                | Returns the `dynamic` block or throws `InventoryDefinitionError`.                                                                                                                                                                                                            |
| `esql_syntax.ts`            | Backticks identifiers; checks an index pattern's character set and that it parses after `FROM`.                                                                                                                                                                              |
| `filters.ts`                | Canonicalises an author's filter: parses it as one boolean expression without parameters and re-prints it from its syntax tree, checking the re-print parses back to itself.                                                                                                 |
| `parse_guard.ts`            | Parses generated text before it is returned; a failure is a generator bug.                                                                                                                                                                                                   |
| `identity.ts`               | The `BY` keys, the identity-presence predicate, the `entity.id` evaluation, the identity compositions as field lists, and a raw column for each `BY` key the evaluation overwrites. The predicate and the evaluation come from the entity store's id compiler verbatim.      |
| `source_plans.ts`           | Query plans from the sources and their probe results: a `TS` plan when the probe found time-series data, a `FROM` plan after it when it found other data, none when it found neither; validated once, and split by metric filter.                                        |
| `columns.ts`                | The output columns in order: `entity.id`, identity fields, attributes (one column per name across sources), metrics in the order the definition declares them (one column per name across sources), `last_seen`. `types`, `_list` and `_plan` all derive their columns here, from the definition, so a source with no plan keeps its columns. |
| `list_query.ts`             | One list query per plan.                                                                                                                                                                                                                                                     |
| `probe_query.ts`            | The probe deciding which plans a pattern gets, and the definition fields it keeps for each pattern.                                                                                                                                                                         |
| `attribute_filters.ts`      | The other dropdowns' selections as one ES\|QL predicate per plan: each column read from the field the plan's source declares, each label matched against every raw value that reads as it, values as named parameters. A plan that cannot match the selections gets none.    |
| `attribute_values_query.ts` | One values query per plan: the distinct values of an attribute among the documents of the type in the window that pass the selections, with value labels applied before the sort and the limit, and empty or over-long values dropped.                                       |

Attributes only for now; metrics, detail and the document filter are later phases.

**Planning.** `planSources(definition, probes)` takes one `SourceProbe` per source, in source order: `{ hasTimeSeries, hasNonTimeSeries, unmappedFields }`. A source gives a `TS` plan when `hasTimeSeries`, a `FROM` plan after it when `hasNonTimeSeries`, and no plan when neither or when every identity composition has a field in `unmappedFields`, so a list query is sent only when it can return rows. Plans are numbered in the resulting order, carry `sourceIndex` and the pattern as the author wrote it, and the 32-plan budget counts them after the split. The pattern reaches the query exactly as written, the schema only requires a non-empty string within the length limit, with no whitespace or commas (one pattern per source).

**List query**, one per plan:

```
SET unmapped_fields="nullify";
TS <index pattern>                            -- TS plan
FROM <index pattern> METADATA _index_mode     -- FROM plan
| WHERE [`_index_mode` != "time_series"        -- FROM plan only
    AND] `@timestamp` >= ?from AND `@timestamp` < ?to
    [AND (<plan filter>)]
    AND <identity present>
    [AND (`<metric field>` IS NOT NULL OR ...)] -- plan with metrics
| STATS `<attr>` = LAST(`<field>`, `@timestamp`) WHERE `<field>` IS NOT NULL, ...,
        `last_seen` = MAX(`@timestamp`)
    BY <identity fields>
| EVAL [`raw:entity.id` = `entity.id`,]      -- a BY key the evaluation overwrites, in practice entity.id
    <entity.id, from the store's id compiler>
| KEEP <this plan's columns>[, `raw:entity.id`]
| SORT `last_seen` DESC NULLS LAST, `entity.id` ASC
| LIMIT <limit>
```

The source keyword is the plan's engine and both name the pattern. `TS` reads only the time-series indices behind it and the `FROM` plan excludes them, a predicate resolved at planning, so no index is read twice and no time-series shard is opened by `FROM`. `METADATA _index_mode` is bare, since Elasticsearch rejects a quoted name there. A plan with metrics keeps only documents carrying at least one of its metric fields, whatever the aggregation (counts and rates included); every metric aggregation ignores its own field's nulls, so each metric keeps the value it has over all of the plan's documents. Attributes are never `BY` keys. Identity is grouped on the raw fields and the id is computed on the aggregated rows. When the identity includes `entity.id`, which the id evaluation overwrites, the grouped column is first copied into `raw:entity.id`, so its raw value and type survive, under a name no author-supplied column can take since field paths contain no `:`.

**Probe query**, one per distinct pattern, run by the executor:

```
SET unmapped_fields="nullify";
FROM <index pattern> METADATA _index_mode
| FORK (WHERE `_index_mode` == "time_series" | LIMIT 1)
       (WHERE `_index_mode` != "time_series" | LIMIT 1)
| KEEP _fork, _index_mode, `@timestamp`[, <identity fields and the attribute and metric fields of every source naming the pattern>]
```

The executor reads the rows to decide which plans the pattern gets, and the column types to tell which kept fields no readable index maps.

**Safety.** The window travels as the named parameters `?from` and `?to`. Every reference the generator writes is backticked. An index pattern may contain only letters, digits, `_`, `.`, `-`, `*`, `?` and `:`, may not start with `-`, and must parse. An author's filter is parsed as a single boolean expression without query parameters and re-printed from its syntax tree; only that canonical text reaches a query, so comments are dropped and string literals may contain anything. Every generated query is parsed before it leaves the generator. Anything a definition gets wrong throws `InventoryDefinitionError`; anything the generator gets wrong throws a plain `Error`.

**Fixtures.** `server/inventory/__fixtures__/definitions.ts` holds test-only definitions (`k8s.deployment`, `k8s.node`, a host-like ranked identity, and an `entity.id` identity alone and leading a ranking) in the store's `dynamic` shape. Nothing registers them.

### Execution

`server/inventory/executor/` runs the generated queries with the request-scoped Elasticsearch client.

| module | does |
| --- | --- |
| `source_probe.ts` | Runs the probe once per distinct pattern and reads which plans can return rows and which kept fields are unmapped. |
| `esql_results_to_rows.ts` | Turns the ES\|QL `columns` and `values` arrays into rows keyed by column name. |
| `esql_client.ts` | Runs one generated query with its named parameters and `include_execution_metadata`, returning rows as objects keyed by column name (multi-values stay arrays) with `took`, documents found, values loaded and the row count. `drop_null_columns` stays off so every plan returns the same columns. |
| `errors/source_error.ts` | Flattens a thrown error to the `{ status, reason }` of a `failed` error; never a stack or the raw body. |
| `value_labels.ts` | Maps an attribute's raw values to its `valueLabels` per plan, before the merge; an unmapped value passes through stringified. |
| `merge.ts` | One row per `entity.id` across plans: attributes from the row with the newest `last_seen`, metrics, identity fields and `entity.id` first non-null in plan order, `last_seen` newest, a null never replacing a value; `provenance` names the source pattern behind each attribute and metric value. A `count` or `count_distinct` is 0, not null, for an entity a plan returns without the counted field, so that 0 wins over a later plan's count like any other value; an entity the plan does not return has no value from it. |
| `plan_result.ts` | Reads from a plan's column types whether it is usable and which of its attribute and metric columns no index maps, one entry per column. |
| `output.ts` | Orders by `last_seen` descending with ties on `entity.id`, takes the limit from the front, sets each plan's `LIMIT` one above the request, derives `truncated` from plan cuts and the limit (there is no count query), and fills every row with every column. |

No metadata API is called and no concrete index is named: the executor learns everything from ES\|QL results.

**Probe.** One probe per distinct pattern, concurrently, each half of its `FORK` reading at most one document. A row whose `_index_mode` is `time_series` gives the `TS` plan. A row of any other mode gives the `FROM` plan when `@timestamp` is not typed `null` (a standard index with documents but no `@timestamp` mapping returns a row with it typed `null`). No row, which is also what a wildcard matching nothing, nothing readable, only empty indices or an alias whose filter matches nothing give, means no plan and no error. Column types describe the whole pattern, not the half a row came from; `unmappedFields` lists the kept fields typed `null`, and a pattern where every identity composition has one of them gets no plan and no error. Any error is a failed probe with Elasticsearch's own status and reason (a concrete name that is missing or unreadable fails verification, a comma list with a missing name answers 404, one with an unreadable name 403), and none of the source's plans run. A partial probe response is a failed probe, since a missing row there does not prove absence. Elasticsearch drops indices the user cannot read like indices that do not exist.

**Reading results.** Every query runs with `unmapped_fields="nullify"`, so a field no index maps comes back as a column of type `null`. `last_seen` of type `null` means no readable index maps `@timestamp` and the plan is unusable. A plan is also unusable when no identity composition has every field mapped; a field the id evaluation overwrites, in practice `entity.id`, which the evaluation types `keyword` even when unmapped, is read from `raw:entity.id`, its value as the documents supplied it, which the response does not carry. An attribute or metric column of type `null` is reported in `unavailableColumns`, one entry per column, and is not fatal. A metric the engine cannot compute is not in the query, so it is never reported there, only in `unsupportedMetrics`. A plan that returns its full limit is cut, and `truncated` is true only when the row limit left rows out. A failed probe or query and a partial result (`is_partial`) do not set `truncated`; a failed one carries its `error`, and a partial plan's rows are kept.

Nothing is cached yet.

The reasoning behind the probe, the result reading and the absence of a count query, with the Elasticsearch behaviours relied on and which of them are documented, is in the note `docs/infra-inventory/notes/entity_inventory_minimal_resolver_proposal.md` in `elastic/observability-dev`.

## Scout

The API suite is `test/scout_entity_inventory/api/`. It sits in a `scout_<name>` folder because Scout picks the custom server config set of that name, `entity_inventory`, which starts Kibana with `--xpack.entityInventory.enabled=true`. Under `test/scout` the default config would run with the plugin disabled and the route would not exist.

Start the servers once, then run the suite against them:

```sh
node scripts/scout start-server --arch stateful --domain classic --serverConfigSet entity_inventory
node scripts/playwright test --config x-pack/solutions/observability/plugins/entity_inventory/test/scout_entity_inventory/api/playwright.config.ts --project local
```

`node scripts/scout run-tests` starts its own servers, so it does not work against ones already running.

The suite loads the `k8s_deployment` archive from `test/scout_entity_inventory/common/es_archives/k8s_deployment/`. It is hand-written; how it is built and what it holds is in `test/scout_entity_inventory/common/README.md`.
