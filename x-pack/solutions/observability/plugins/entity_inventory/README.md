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
      "description": "A Kubernetes deployment, identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_deployment) and the OpenTelemetry k8sclusterreceiver.",
      "identityFields": ["orchestrator.cluster.name", "kubernetes.namespace", "kubernetes.deployment.name"],
      "columns": [
        { "name": "entity.id", "kind": "id", "label": "ID" },
        { "name": "orchestrator.cluster.name", "kind": "identity", "label": "Cluster" },
        { "name": "kubernetes.namespace", "kind": "identity", "label": "Namespace" },
        { "name": "kubernetes.deployment.name", "kind": "identity", "label": "Deployment" },
        { "name": "k8s.deployment.paused", "kind": "attribute", "label": "Paused" },
        { "name": "k8s.deployment.label.app", "kind": "attribute", "label": "App" },
        { "name": "k8s.deployment.uid", "kind": "attribute", "label": "UID" },
        { "name": "k8s.deployment.available", "kind": "metric", "agg": "last", "unit": "count" },
        { "name": "k8s.deployment.desired", "kind": "metric", "agg": "last", "unit": "count" },
        { "name": "k8s.container.restarts", "kind": "metric", "agg": "max", "unit": "count" },
        { "name": "last_seen", "kind": "last_seen", "label": "Last seen" }
      ],
      "suggestedFilters": ["orchestrator.cluster.name", "kubernetes.namespace"],
      "sources": [
        {
          "indexPattern": "metrics-kubernetes.state_deployment-*",
          "filter": "metricset.name == \"state_deployment\""
        },
        { "indexPattern": "metrics-k8sclusterreceiver.otel-*" }
      ],
      "defaultColumns": ["kubernetes.deployment.name", "kubernetes.namespace", "orchestrator.cluster.name", "k8s.deployment.available", "last_seen"],
      "category": "kubernetes"
    }
  ]
}
```

A column's optional `label` is its user-facing text. It comes from the definition's `dynamic.displayLabels` (a list of `{ name, label }`, where `name` is an identity field or an attribute), with built-in defaults for `entity.id` ("ID") and `last_seen` ("Last seen"). A column with no label is shown by its `name`. Only this route returns labels; the `_list` response columns stay `{ name, kind }`.

`defaultColumns` comes from the definition's `dynamic` block as declared: the columns visible by default, in display order, which may include `last_seen`. The route fills in no default and leaves the field out when the definition does, so the app can tell a type without it and show every column. The first column leads the row and names the entity; when it has no value for an entity, the app falls back to the first non-null identity field.

`category` comes from the definition's `dynamic` block as declared: the family the type is grouped under, `hosts` or `kubernetes`. The route leaves the field out when the definition does.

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
| `probes` | One entry per distinct source pattern: `indexPattern`, `esql`, `params`, `outcome` (`time_series`, `no_time_series` or `failed`), `isPartial`, `error` and the same execution metadata as `queries`; a probe that threw has null metadata. `error` is null unless `outcome` is `failed`. |
| `timings` | Server phases in fractional milliseconds: `definitionMs`, `planningMs` (probes and query generation), `probesMs` (part of `planningMs`), `queriesMs`, `processingMs` and `totalMs`, their sum. |
| `unavailableColumns` | `{ column, indexPattern, field }`, one per attribute or metric column whose field no index behind that source's pattern maps; its value is null. A metric the plan's engine cannot compute is in `unsupportedMetrics` only, even when another column reads the same unmapped field. |
| `unsupportedMetrics` | `{ indexPattern, engine, column, field, agg }` for a metric the plan engine cannot compute (e.g. a rate under `FROM`); omitted from that plan's STATS. The app lists these in the section-header warning tip, after the source problems. |

Anything about one source degrades the result and never fails the request. A lost probe or query carries `error: { kind, status, reason }`, never a stack: `kind` is `failed` (Elasticsearch answered with an error or did not answer; always the kind of a probe's error) or `unusable` (the response was read and its rows dropped). `status` is the Elasticsearch HTTP status of a `failed` error, null when there was no response, and always null for `unusable`. `reason` is the Elasticsearch error type and reason, or the executor's explanation. A failed query has no response to judge, so a query is never both.

- A probe that fails for a reason other than verification: none of the source's plans run, and the probe carries the error.
- A plan query that fails: the other plans still return rows, and the query carries the error.
- A plan whose response is partial (`is_partial`, some shards or clusters did not answer): its rows are kept and `isPartial` is true. `error` stays null unless the plan is also unusable, which drops its rows.
- A plan that reads nothing usable, because no readable index behind its pattern maps `@timestamp` or its identity fields are unmapped: the plan's rows are dropped and its query carries an `unusable` error. A user who can read none of the source indices gets `rows: []`, an error on every query and `truncated: false`.

A metric column of a row is null when no source produced a value for that entity. A null is not an error and sets no `error` on a probe or query. The response tells the reasons apart:

| reason                                                                                                                                                                                                                                   | where it shows                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| No index behind the source's pattern maps the metric's field.                                                                                                                                                                            | `unavailableColumns`                                                                                              |
| The metric's `agg` is `sum_rate`, `max_rate`, `avg_rate` or `min_rate`, and no time-series index exists behind the source's pattern. These aggregations run only under `TS`, and the source has only a `FROM` plan.                      | `unsupportedMetrics` with `engine` `FROM`, and `probes` with `outcome` `no_time_series`; not `unavailableColumns` |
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
| `probes` | One entry per distinct source pattern, in source order: `indexPattern`, `request`, `hasTimeSeries`, whether the probe found a readable time-series index (null when the probe failed), and `error`, as on a `_list` probe. |
| `queries` | One entry per plan query `_list` would send, in plan order: `indexPattern`, `engine` (`TS` or `FROM`) and `request`. A source whose probe failed has none, as in `_list`. |

Each `request` is the body to send to Elasticsearch's `POST /_query` unchanged: `query`, `params` (the named parameters, never interpolated) and `include_execution_metadata: true`. A probe that fails carries its `error` and never fails the request. The request errors and their statuses are those of `_list`.

### `POST /internal/entity_inventory/entities/{type}/_details`

Returns a bucketed series per requested entity and metric over the window, for the rows a client already has from `_list`. Metrics only: no attributes and no `last_seen`.

Body, strict (an unknown key is a 400):

| key          |          |                                                                                                                                                                                                          |
| ------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to` | required | As in `_list`                                                                                                                                                                                            |
| `entities`   | required | 1 to 100 entities. Each maps identity fields (1 to 512 characters, at most 8) to the raw value of a `_list` row: a string of 1 to 1,024 characters, a number, a boolean or null. A missing field counts as null |

```json
{
  "from": "2026-12-03T08:00:00.000Z",
  "to": "2026-12-03T10:00:00.000Z",
  "entities": [{ "kubernetes.namespace": "default", "kubernetes.deployment.name": "checkout" }]
}
```

Response:

| key | |
| --- | --- |
| `timeseries` | Keyed by the `_list` row's `entity.id`, then by metric column name, so a cell reads `timeseries[row['entity.id']]?.[column]`. Each series is `{ x, y }` in ascending `x`: `x` the bucket start as an ISO timestamp, `y` the metric value in that bucket, with scale and offset applied as in `_list`. A bucket without a value has no point; an entity without a value for any metric is absent, and a metric without a value is absent from its entity |
| `truncated` | True when a details query returned 10,000 rows, its `LIMIT`, so later rows may be missing. 100 entities with all 100 buckets filled is exactly 10,000 rows, so it can be true with nothing lost |
| `queries` | One entry per details query sent, in plan order, as on `_list` |
| `probes` | As on `_list` |
| `timings` | As on `_list` |
| `unsupportedMetrics` | As on `_list`, for every plan of a source whose probe did not fail |

Example response, diagnostics left out:

```json
{
  "timeseries": {
    "k8s.deployment:default/checkout": {
      "k8s.deployment.available": [
        { "x": "2026-12-03T08:00:00.000Z", "y": 3 },
        { "x": "2026-12-03T08:01:00.000Z", "y": 3 }
      ],
      "k8s.deployment.desired": [{ "x": "2026-12-03T08:00:00.000Z", "y": 3 }]
    }
  },
  "truncated": false
}
```

How it runs: one details query per plan that has a metric its engine can compute, after the same probes as `_list`, run concurrently. Each query asks for at most 100 buckets over the window (`TBUCKET(100, ?from, ?to)`; Elasticsearch picks the interval and the response does not state it). Per entity and metric, the first plan in plan order with any value supplies the whole series; plans are never mixed within a series. A failed probe or query degrades the result as on `_list` and never fails the request.

Errors that fail the request:

| request                                                                                                     | status |
| ----------------------------------------------------------------------------------------------------------- | ------ |
| The type has no entity definition, or has no `dynamic` block                                                | 404    |
| `type` is not a valid type name                                                                             | 400    |
| `from` or `to` is missing or not an ISO 8601 instant, or `from >= to`                                       | 400    |
| `entities` is empty or has more than 100 entries, or an entity breaks the bounds above                      | 400    |
| An entity names a field that is not an identity field of the type, or has no non-null identity value        | 400    |
| The type's identity is the `entity.id` field itself, so a `_list` row carries no raw value to send          | 400    |
| An unknown body key                                                                                         | 400    |
| The definition cannot be turned into queries                                                                | 400    |

### `POST /internal/entity_inventory/filters/_values`

Returns the distinct values a dropdown can offer for one attribute, merged across the sources of the types in scope, narrowed by the other dropdowns, by a document filter and by the time range.

Body, strict (an unknown key such as `dsl` is a 400):

| key          |          |                                                                                                                                                                                                                                                                                               |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attribute`  | required | The column to list: an attribute or identity field, 1 to 512 characters, that at least one type in `types` lists in its `suggestedFilters`                                                                                                                                                    |
| `types`      | required | 1 to 32 type ids. A type that does not suggest the attribute is left out                                                                                                                                                                                                                      |
| `filters`    | optional | The other dropdowns' selections: column name to the values selected, as the response shows them (value labels applied). At most 16 columns and 100 values each. A source reads each column from the field it declares for it, and a label is matched against every raw value that reads as it |
| `selected`   | optional | The values currently selected in this dropdown, at most 100                                                                                                                                                                                                                                   |
| `search` | optional | A text of the dropdown search, trimmed, at most 256 characters. Only the values that contain it are returned, ignoring the case, and no selected value is reported as no longer offered |
| `documentFilter` | optional | One clause of Query DSL on the fields of the source documents, for example `{ bool: { filter: [...], must_not: [...] } }`. It has exactly one key. Only the values of the documents that match it are returned. The server passes it as the `filter` of the ES\|QL request and never reads or rewrites it, so it narrows the values queries and not the probes. The app builds it from the search bar (the query and the filter pills) with the settings of the user. A selected value that no matching document has comes back in `invalidSelections`. A field name with a wildcard such as `host.*` is not expanded, as the clause is built without a data view |
| `from`, `to` | required | As in `_list`                                                                                                                                                                                                                                                                                 |
| `limit`      | optional | integer 1–9,999, default 9,999                                                                                                                                                                                                                                                                |

Response:

| key | |
| --- | --- |
| `values` | The distinct values, sorted, with value labels applied, at most `limit`. A value that is empty or longer than 256 characters is not offered, because the route could not take it back as a selection |
| `invalidSelections` | The `selected` values that are not in `values`: no longer offered, or cut by `limit` (then `truncated` is true). Every selected value is in one of the two lists |
| `truncated` | True only when `limit` left values out |
| `errors` | `{ indexPattern, status, reason }` per source problem, never a stack; unlike `_list`, the errors of this route are a top-level list. A source whose probe or query failed, whose pattern has no readable index that maps `@timestamp`, or whose answer is partial is listed and never fails the request. `status` is the Elasticsearch HTTP status, null when there was no response or no request failed |

How it runs: one values query per source plan that can contribute, run concurrently. A source that declares no field for the attribute is neither probed nor queried. The value labels, the selections and the length filter are part of the query, and the values go in as named parameters, never as text. The values come from the documents of the window, not from entities, so a value that only a hidden duplicate of an entity carries is still offered.

Errors that fail the request:

| request                                                                                 | status |
| --------------------------------------------------------------------------------------- | ------ |
| No type in `types` suggests `attribute`                                                 | 400    |
| A type has no entity definition, or has no `dynamic` block                              | 404    |
| A body key is missing or invalid, `from >= to`, or `limit` is not an integer in 1–9,999 | 400    |
| A `documentFilter` that is not one clause, is nested too deeply or is too large         | 400    |
| An unknown body key                                                                     | 400    |
| The definition cannot be turned into queries                                            | 400    |

### Access control (interim)

Kibana checks no privilege on the inventory routes: they declare `INTERIM_AUTHZ` (`server/routes/interim_authz.ts`), which is `AuthzDisabled.delegateToESClient`. Every probe and plan query runs with the request-scoped Elasticsearch client, so Elasticsearch enforces the user's index privileges: an index the user cannot read is left out like one that does not exist, and a source with none readable has an error on its queries. This is acceptable for now because the routes are internal and the plugin is off by default. `types` reads definitions, not indices, so any authenticated user gets the same types. [elastic/observability-dev#6244](https://github.com/elastic/observability-dev/issues/6244) replaces this with the inventory's privilege model.

Errors thrown by the inventory service reach clients through `server/routes/create_server_route.ts`: `InventoryTypeNotFoundError` becomes 404, `InventoryRequestError` and `InventoryTypeDefinitionError` become 400, each with the error message only. Any other error is rethrown unchanged.

The UI is the separate `entityInventoryApp` plugin (`x-pack/solutions/observability/plugins/entity_inventory_app`), disabled by default via `xpack.entityInventoryApp.enabled`. It still runs on static fixtures (`public/inventory_api/fixture_client.ts`) and does not call these routes yet.

## Registered definitions

`server/definitions/` holds the definitions this plugin registers with the entity store during its
own `setup()`, grouped by family (`kubernetes/` today). `ENTITY_DEFINITIONS` is the whole list, and
each one carries `managedBy: { kind: 'plugin', id: 'entityInventory' }`. The registry validates a
definition when it is registered: one it rejects is logged and skipped, and Kibana keeps starting.
It logs the types it registered at debug, or the rejected ones as an error. At start it logs the
names of every definition the store holds, its own and the built-ins.

Kubernetes names are unique only within a cluster, and the cluster name is not on every document, so a namespaced Kubernetes type ranks `orchestrator.cluster.name`/`kubernetes.namespace`/name first and falls back to `kubernetes.namespace`/name; a cluster-scoped type does the same with `orchestrator.cluster.name`/name and name.

Registered today:

The identity fields are ECS names; the ECS<->OTel alias layer resolves them on the OTel streams. Each Elastic Agent Kubernetes dataset holds one metricset, so those sources take no filter (`k8s.deployment` keeps its `state_deployment` filter). The k8sclusterreceiver stream holds every kind and `k8sattributes` can copy owner names onto pod documents (only when it matches pods by uid or IP), so each OTel source is filtered to a metric only the kind's own documents carry, except `k8s.deployment`, which reads container restarts from those pod documents, and the `k8s.node` kubeletstats source, whose node metrics keep it to node documents through the metric presence check.

OpenTelemetry collector settings the sources depend on: `k8sattributes` matching pods by uid or IP for the owner names `k8s.deployment` reads from pod and container documents; `allocatable_types_to_report: [cpu, memory]` on the k8s_cluster receiver for node allocatable cpu and memory; and the `k8s.kubelet.version` resource attribute enabled on the k8s_cluster receiver for the kubelet version. For `k8s.node` architecture, the `host.arch` resource attribute enabled on the `system` resource detector, which is off by default (`os.type` is on). Elastic's kube-stack values enable the allocatable metrics, the kubelet version and `host.arch`. The OpenTelemetry `k8s.pod.ip` is not read, because a collector's resource detection can stamp its own pod IP onto every cluster-receiver document. Every type below has the category `kubernetes`.

| type | identified by | sources (filter) |
| --- | --- | --- |
| `k8s.node` | `<cluster>/<name>` (`orchestrator.cluster.name`, `kubernetes.node.name`), falling back to `<name>` | `metrics-kubernetes.state_node-*`; `metrics-k8sclusterreceiver.otel-*` twice, once for the ready condition (`k8s.node.condition_ready IS NOT NULL`) and once for the allocatable metrics (`allocatable_cpu` or `allocatable_memory` present), which the receiver writes to separate documents; `metrics-kubernetes.node-*` and `metrics-kubeletstatsreceiver.otel-*` for usage, filesystem, OS and architecture, the OTel one unfiltered: the metric presence check keeps it to node documents |
| `k8s.namespace` | `<cluster>/<name>` (`orchestrator.cluster.name`, `kubernetes.namespace`), falling back to `<name>` | `metrics-kubernetes.state_namespace-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.namespace.phase IS NOT NULL`) |
| `k8s.deployment` | `<cluster>/<namespace>/<name>` (`orchestrator.cluster.name`, `kubernetes.namespace`, `kubernetes.deployment.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_deployment-*` (`state_deployment`); `metrics-k8sclusterreceiver.otel-*` (unfiltered) |
| `k8s.replicaset` | `<cluster>/<namespace>/<name>` (`kubernetes.replicaset.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_replicaset-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.replicaset.desired IS NOT NULL`) |
| `k8s.statefulset` | `<cluster>/<namespace>/<name>` (`kubernetes.statefulset.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_statefulset-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.statefulset.desired_pods IS NOT NULL`) |
| `k8s.daemonset` | `<cluster>/<namespace>/<name>` (`kubernetes.daemonset.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_daemonset-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.daemonset.desired_scheduled_nodes IS NOT NULL`) |
| `k8s.job` | `<cluster>/<namespace>/<name>` (`kubernetes.job.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_job-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.job.active_pods IS NOT NULL`) |
| `k8s.cronjob` | `<cluster>/<namespace>/<name>` (`kubernetes.cronjob.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_cronjob-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.cronjob.active_jobs IS NOT NULL`) |
| `k8s.pod` | `<uid>` (`kubernetes.pod.uid`); no cluster, the uid is globally unique | `metrics-kubernetes.state_pod-*`; `metrics-k8sclusterreceiver.otel-*` (`k8s.pod.phase IS NOT NULL`) |
| `k8s.service` | `<cluster>/<namespace>/<name>` (`kubernetes.service.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_service-*` |
| `k8s.persistentvolumeclaim` | `<cluster>/<namespace>/<name>` (`kubernetes.persistentvolumeclaim.name`), falling back to `<namespace>/<name>` | `metrics-kubernetes.state_persistentvolumeclaim-*` |

The same namespace and name in two named clusters are two entities. Entities in clusters without a name are identified without the cluster, so two unnamed clusters still merge. One known ingest gap: the Elastic Agent's final `state_job` document for a deleted job carries no cluster name, so a deleted job is listed in both id forms until that document leaves the window.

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
| `source_plans.ts`           | Query plans from the sources and their probe results: a `FROM` plan per source, and a `TS` plan before it when the probe found a time-series index, validated once. A later phase also splits a source by metric filter.                                                     |
| `columns.ts`                | The output columns in order: `entity.id`, identity fields, attributes (one column per name across sources), metrics in the order the definition declares them (one column per name across sources), `last_seen`. `types`, `_list` and `_plan` all derive their columns here. |
| `list_query.ts`             | One list query per plan.                                                                                                                                                                                                                                                     |
| `probe_query.ts`            | The probe deciding whether a source gets a `TS` plan.                                                                                                                                                                                                                        |
| `attribute_filters.ts`      | The other dropdowns' selections as one ES\|QL predicate per plan: each column read from the field the plan's source declares, each label matched against every raw value that reads as it, values as named parameters. A plan that cannot match the selections gets none.    |
| `attribute_values_query.ts` | One values query per plan: the distinct values of an attribute among the documents of the type in the window that pass the selections, with value labels applied before the sort and the limit, and empty or over-long values dropped.                                       |
| `details_entity_identity_filter.ts` | The `_details` entities as one `WHERE` filter on the raw identity fields: per entity its fields joined with `AND` (`IS NULL` for a null or missing value), the entities joined with `OR`, values as named parameters. |
| `details_query.ts` | One details query per plan with a computable metric: the metrics of the requested entities per time bucket. |

Attributes only for now; metrics, detail and the document filter of the list and count routes are later phases.

**Planning.** `planSources(definition, probes)` takes one `SourceProbe` per source, in source order: `{ hasTimeSeries }`, whether a readable time-series index exists behind its pattern. Every source gives a `FROM` plan; one with `hasTimeSeries` also gives a `TS` plan, listed first. Plans are numbered in the resulting order, carry `sourceIndex` and the pattern as the author wrote it, and the 32-plan budget counts them after the split. The pattern reaches the query exactly as written, the schema only requires a non-empty string within the length limit, with no whitespace or commas (one pattern per source).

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

**Details query**, one per plan with a metric its engine can compute, for `_details`:

```
SET unmapped_fields="nullify";
TS <index pattern>                            -- TS plan
FROM <index pattern> METADATA _index_mode     -- FROM plan
| WHERE [`_index_mode` != "time_series"        -- FROM plan only
    AND] `@timestamp` >= ?from AND `@timestamp` < ?to
    [AND (<plan filter>)]
    AND <identity present>
    AND (`<metric field>` IS NOT NULL OR ...)
    AND ((`<identity field>` == ?id_0_0 AND ...) OR ...)  -- the requested entities
| STATS `<metric>` = <agg>, ...
    BY `bucket` = TBUCKET(100, ?from, ?to), <identity fields>
| EVAL [<metric scale and offset>,] <entity.id, from the store's id compiler>
| KEEP `entity.id`, <identity fields>, <this plan's metrics>, `bucket`
| SORT `entity.id` ASC, `bucket` ASC
| LIMIT 10000
```

The list query without attributes and `last_seen`, grouped by bucket as well. The entity filter is on the raw identity fields in the first `WHERE`, not on `entity.id`, which exists only after the `EVAL`, so Elasticsearch reads only the requested entities' documents. A type whose identity is the `entity.id` field itself gets no details query: the route answers 400.

**Probe query**, one per distinct pattern, run by the executor:

```
SET unmapped_fields="nullify";
TS <index pattern>
| KEEP `@timestamp`
| LIMIT 0
```

The executor reads the type of the `@timestamp` column to decide whether the source gets a `TS` plan.

**Safety.** The window travels as the named parameters `?from` and `?to`. Every reference the generator writes is backticked. An index pattern may contain only letters, digits, `_`, `.`, `-`, `*`, `?` and `:`, may not start with `-`, and must parse. An author's filter is parsed as a single boolean expression without query parameters and re-printed from its syntax tree; only that canonical text reaches a query, so comments are dropped and string literals may contain anything. Every generated query is parsed before it leaves the generator. Anything a definition gets wrong throws `InventoryDefinitionError`; anything the generator gets wrong throws a plain `Error`.

**Fixtures.** `server/inventory/__fixtures__/definitions.ts` holds test-only definitions (`k8s.deployment`, `k8s.node`, a host-like ranked identity, and an `entity.id` identity alone and leading a ranking) in the store's `dynamic` shape. Nothing registers them.

### Execution

`server/inventory/executor/` runs the generated queries with the request-scoped Elasticsearch client.

| module | does |
| --- | --- |
| `source_probe.ts` | Runs the probe once per distinct pattern and reads whether a time-series index exists behind it. |
| `esql_results_to_rows.ts` | Turns the ES\|QL `columns` and `values` arrays into rows keyed by column name. |
| `esql_client.ts` | Runs one generated query with its named parameters and `include_execution_metadata`, returning rows as objects keyed by column name (multi-values stay arrays) with `took`, documents found, values loaded and the row count. `drop_null_columns` stays off so every plan returns the same columns. |
| `errors/source_error.ts` | Flattens a thrown error to the `{ status, reason }` of a `failed` error; never a stack or the raw body. |
| `value_labels.ts` | Maps an attribute's raw values to its `valueLabels` per plan, before the merge; an unmapped value passes through stringified. |
| `merge.ts` | One row per `entity.id` across plans: attributes from the row with the newest `last_seen`, metrics, identity fields and `entity.id` first non-null in plan order, `last_seen` newest, a null never replacing a value; `provenance` names the source pattern behind each attribute and metric value. A `count` or `count_distinct` is 0, not null, for an entity a plan returns without the counted field, so that 0 wins over a later plan's count like any other value; an entity the plan does not return has no value from it. |
| `plan_result.ts` | Reads from a plan's column types whether it is usable and which of its attribute and metric columns no index maps, one entry per column. |
| `output.ts` | Orders by `last_seen` descending with ties on `entity.id`, takes the limit from the front, sets each plan's `LIMIT` one above the request, derives `truncated` from plan cuts and the limit (there is no count query), and fills every row with every column. |
| `metric_series.ts` | One series per entity and metric from the details query rows, taken whole from the first plan in plan order with a value for it; rows without a string `entity.id` or `bucket` are dropped. |

No metadata API is called and no concrete index is named: the executor learns everything from ES\|QL results.

**Probe.** One probe per distinct pattern, concurrently: `TS <pattern> | KEEP @timestamp | LIMIT 0`. `@timestamp` of any type other than `null` means a time-series index exists and the source gets a `TS` plan. `null`, no column, or a verification error (a concrete index that is not time series, a name that does not exist) means none. Any other failure is a source error and no plan of the source runs: the `FROM` plan excludes time-series indices, so reading the failure as "none" would silently leave them out. The decision reads the error type, never the message. Elasticsearch drops indices the user cannot read like indices that do not exist.

**Reading results.** Every query runs with `unmapped_fields="nullify"`, so a field no index maps comes back as a column of type `null`. `last_seen` of type `null` means no readable index maps `@timestamp` and the plan is unusable. A plan is also unusable when no identity composition has every field mapped; a field the id evaluation overwrites, in practice `entity.id`, which the evaluation types `keyword` even when unmapped, is read from `raw:entity.id`, its value as the documents supplied it, which the response does not carry. An attribute or metric column of type `null` is reported in `unavailableColumns`, one entry per column, and is not fatal. A metric the engine cannot compute is not in the query, so it is never reported there, only in `unsupportedMetrics`. A plan that returns its full limit is cut, and `truncated` is true only when the row limit left rows out. A failed probe or query and a partial result (`is_partial`) do not set `truncated`; a failed one carries its `error`, and a partial plan's rows are kept.

Nothing is cached yet.

### OTel entity events (feature flag)

With `observability.entityEventsEnabled` on (off by default), `_list` and `_plan` add one `FROM logs-*.otel-*,logs.otel*` query per Kubernetes type that reads [OTel entity events](https://opentelemetry.io/docs/specs/otel/entities/entity-events/), as emitted by the k8sclusterreceiver. Event `entity.type` matches the definition type, so definitions need no changes. Event rows are last in plan order, so source metrics and identity win, while attributes come from the row with the newest `last_seen`, which may be the event. Event rows are matched to metric rows by `k8s.<type>.uid`. An `entity.delete` removes only the event-sourced row. A verification error from this query is ignored.

`_details` and `filters/_values` do not read entity events yet.

To try it locally, add to `kibana.dev.yml`:

```yaml
feature_flags.overrides:
  observability.entityEventsEnabled: true
```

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
