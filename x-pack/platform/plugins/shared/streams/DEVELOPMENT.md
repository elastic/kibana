# Streams Development Guide

This document explains how to develop Streams V2 — unit-scoped map, YAML unit model, and the Kibana unit APIs.

Legacy wired / classic streams are documented in [`LEGACY_DEVELOPMENT.md`](./LEGACY_DEVELOPMENT.md).

Also consult the [streams-spec](https://github.com/elastic/streams-spec/tree/main/docs) repo for up to date ADRs, the official schema etc.

## Feature flags

Two layers of flags exist. **Kibana config** (`kibana.dev.yml`) is evaluated at server start. **Advanced Settings** (`uiSettings`) are per-space and some of them are UI-readonly, so they must be set via `uiSettings.overrides` rather than the Advanced Settings page.

### Kibana config (`kibana.dev.yml`)

```yaml
# Registers the Map saved object types. Required for unit GET/PUT.
# Restart Kibana after changing it.
xpack.streams.canvas.enabled: true

# Required: unit PUT returns 503 without a distributor. The distributor Tilt
# writes these to streams-config-distributor/.tilt/kibana/kibana.dev.yml.snippet.
xpack.streams.distributor.url: "https://localhost:18443"
xpack.streams.distributor.ssl.certificate: /path/to/streams-config-distributor/.tilt/kibana/client.crt
xpack.streams.distributor.ssl.key: /path/to/streams-config-distributor/.tilt/kibana/client.key
xpack.streams.distributor.ssl.certificateAuthorities: /path/to/streams-config-distributor/.tilt/kibana/ca.crt
# Optional: the pipeline preview service. It reuses the distributor.ssl.* certificate above.
# No local service exists yet, so leave it unset; the preview routes then answer 503.
# See "Preview APIs".
# xpack.streams.preview.url: "https://<preview-service-host>"
# Needed only to publish units with secrets. See "Credentials".
xpack.streams.encryptionKey.path: /tmp/streams-encryption-key

uiSettings.overrides:
  observability:streamsEnableCanvas: true
```

To run the distributor and the rest of the backend locally, use the [`@kbn/streams-dev-cli`](../../../packages/private/kbn-streams-dev-cli/README.md) package.

`xpack.streams.canvas.enabled` and `observability:streamsEnableCanvas` are **not** interchangeable:

| Flag | What it actually gates |
| --- | --- |
| `xpack.streams.canvas.enabled` | Saved object **registration** for `streams-configuration` and `streams-ui-metadata` ([Scenario B WIP](https://www.elastic.co/docs/extend/kibana/key-concepts/saved-objects/validate#saved-objects-wip-types-scenario-b)). |
| `observability:streamsEnableCanvas` | Unit HTTP APIs (`GET`/`PUT`/`POST …/_reset` on `/internal/streams/unit/{id}`), the preview APIs (`POST …/_sample` and `POST …/_simulate` on the same path), the component catalogue APIs (`GET /internal/streams/components`, `POST /internal/streams/components/_validate`) and the Map UI. |

You need both on for a working local Map. If only the uiSetting is on, the APIs return 404-style "not enabled" or fail when writing because the types were never registered.

### Advanced Settings (`uiSettings`)

Registered in `server/feature_flags.ts`. All `requiresPageReload: true`.

| Setting | Default | UI-editable | Purpose |
| --- | --- | --- | --- |
| `observability:streamsEnableCanvas` | `false` | No (`readonlyMode: ui`) | New Streams Map + unit APIs |

Settings marked UI-readonly can only be turned on through `uiSettings.overrides` in `kibana.yml` / `kibana.dev.yml`.

## Access via URL

With the feature flags enabled you can then access V2 via `/app/streams/v2/unit/default/map`. `/app/streams` redirects there for a user with V2 access (see "Privileges"). A user who also has Streams access gets a Classic Streams tab with the V1 list, and lands on it by default. Without Streams access the tab is hidden, the user lands on the Map, and `/app/streams/v2/unit/{unitId}/classic` redirects to the Map.

## Privileges

1. **Kibana feature privileges** (Streams V2 `read` / `all`) gate every V2 route and the V2 UI.
2. **The user's Elasticsearch privileges** apply where Kibana calls Elasticsearch as the user: destination indices and stats, and minting API keys.
3. **Kibana's own credentials** cover the unit saved objects, the config distributor, the pipeline preview service and key revocation, so the user needs nothing for those.

### Kibana features

| Feature (`kibana.jsonc` id) | Privilege | API privileges | UI capabilities | In base privileges |
| --- | --- | --- | --- | --- |
| Streams (`streams`) | `all` | `read_stream`, `manage_stream` | `show`, `manage` | Yes |
| Streams (`streams`) | `read` | `read_stream` | `show` | Yes |
| Streams V2 (`streamsV2`) | `all` | `read_streams_v2`, `manage_streams_v2` | `show`, `manage` | Yes |
| Streams V2 (`streamsV2`) | `read` | `read_streams_v2` | `show` | Yes |

- `streamsV2` exists only when `xpack.streams.canvas.enabled` is `true`.
- Base `all` / `read` include V2 `all` / `read`, so `editor` gets V2 `all`. That's the Kibana side only (see "Known gap: minting keys").
- Granted per space, but the unit is shared, so V2 `all` in any space can edit it.
- In Elasticsearch it is the application privilege `{ "application": "kibana-.kibana", "privileges": ["feature_streamsV2.all"], "resources": ["*"] }`. Use `space:<id>` for one space and `feature_streamsV2.read` for read.
- The data stream stats routes (`/internal/streams/doc_counts/*`, `/internal/streams/storage_stats`) accept `read_stream` or `read_streams_v2`. Other legacy routes need `read_stream` / `manage_stream`.
- V2 access means `streamsV2.show` plus `observability:streamsEnableCanvas` on in the space. It decides the nav entry and whether `/` redirects to `/v2/unit/default/map`.
- Without `streamsV2.manage`, the Map and the Sources and Destinations tables are read-only.

### What each V2 request needs

"As Kibana" calls need nothing from the user. Index privileges are on the destination targets (see "Destination targets").

| Request | Kibana API privilege | Kibana calls | The user's Elasticsearch privileges |
| --- | --- | --- | --- |
| `GET /internal/streams/unit/{id}` | `read_streams_v2` | The unit saved object, through an internal client | None |
| `PUT /internal/streams/unit/{id}` | `manage_streams_v2` | The unit saved object, the distributor (Kibana's mTLS client certificate), `DELETE /_security/api_key` as Kibana, an empty `POST <endpoint>/_prometheus/api/v1/write` with the user's key for new or changed remote Elasticsearch destinations, and `_has_privileges` then `POST /_security/api_key` as the user to mint a local Elasticsearch destination key | None, except when the `PUT` mints a key (see "API keys") |
| `POST /internal/streams/unit/{id}/_validate` | `manage_streams_v2` | The unit saved object, the distributor, the remote Elasticsearch check with the user's key, and `_has_privileges` as the user when the save would mint a local Elasticsearch destination key | None, except when the save would mint a key: without the privileges it answers 403 like the `PUT` |
| `GET /internal/streams/components` | `read_streams_v2` | The distributor | None |
| `POST /internal/streams/components/_validate` | `manage_streams_v2` | The distributor | None |
| `POST /internal/streams/unit/{id}/_sample` | `manage_streams_v2` | The pipeline preview service (Kibana's mTLS client certificate). No saved object is read. | None |
| `POST /internal/streams/unit/{id}/_simulate` | `manage_streams_v2` | The pipeline preview service (Kibana's mTLS client certificate). No saved object is read. | None |
| `GET /internal/streams/unit/{id}/_resolve_indices?start=&end=` | `read_streams_v2` | `POST /_query` (ES\|QL) on `metrics-streams.otel-default` for the indices each local Elasticsearch destination wrote to in the range, then `GET /_resolve/index/<those names>`, `GET /_data_stream/<names>`, `POST /_security/user/_has_privileges` | `read` on `metrics-streams.otel-default`, which fails the request as `forbidden` without it, and `view_index_metadata` on the destination targets (see "Destination targets"). Indices the user can't see are left out. |
| `GET /internal/streams/indices/{name}` | `read_streams_v2` | `GET /_data_stream/<name>`, `GET /<name>`, `POST /_security/user/_has_privileges` | `view_index_metadata`. The response reports `monitor` and `read_failure_store`, which the UI uses to show or hide panels. |
| `POST /internal/streams/unit/{id}/_stats` | `read_streams_v2` | `POST /_query` (ES\|QL) on `metrics-streams.otel-default` | `read` on `metrics-streams.otel-default`. Without it, the stats fail as `forbidden`. |
| `/internal/streams/doc_counts/{total,degraded,failed,ingestion}`, `/internal/streams/storage_stats` | `read_stream` or `read_streams_v2` | `GET /_data_stream`, `_search`, ES\|QL on `<name>::failures`, and `_metering/stats` on Serverless | `view_index_metadata` and `read`, plus `read_failure_store` for failed-document counts |
| `GET /internal/dataset_quality/data_streams/stats` (index page storage and ingestion cards) | None (the route checks Elasticsearch only) | Data stream stats as the user | `monitor`. Data streams without it are left out. |
| ES\|QL through the data plugin (ingest rate charts, index page quality) | None | `POST /_query` as the user | `read`, plus `read_failure_store` for `::failures` |
| `GET /internal/streams/sources/api_keys` | `manage_streams_v2` | The key registry on the unit saved object | None |
| `GET /internal/streams/sources/api_key/privileges`, `POST /internal/streams/destinations/api_key/privileges` | `manage_streams_v2` | `POST /_security/user/_has_privileges` | None: the route reports what is missing |
| `POST /internal/streams/sources/api_key` | `manage_streams_v2` | `_has_privileges`, then `POST /_security/api_key` as the user | See "API keys" |
| `DELETE /internal/streams/sources/api_key` | `manage_streams_v2` | `DELETE /_security/api_key` as Kibana | None |

Unit saved objects use an internal client that skips the security and spaces extensions, so the route privilege is the only check.

### API keys

Kibana mints keys as the user. Elasticsearch caps a key at its creator's privileges, and a key beyond them is created but never authenticates. So Kibana first runs `_has_privileges` as the user, and the source key route or the unit `PUT` answers 403 if that fails. Privileges are snapshotted at mint, so re-create keys after changing a role.

The unit `PUT` mints the key of each local Elasticsearch destination with no stored key. It mints after every other check and the distributor validation, which runs with a placeholder key, and records each key before it writes the unit. A stored key Kibana minted stays while the destination keeps its id and write patterns, so a retried save mints nothing. Otherwise the `PUT` mints a new one. A stored key the registry does not know, or a secret sent with the request, is used as is. Only the `api_key` of one local Elasticsearch destination may reference a key Kibana minted. Any other reference gets a 400 from the `PUT` and `_validate`. `_validate` never mints.

| Key | Kibana passes as `role_descriptors` | The minting user needs | `failure` when missing |
| --- | --- | --- | --- |
| Managed source (`otlp`, `async-bulk`, `prometheus-remote-write`) | `streams` / `write` on `source:<id>` | `manage_own_api_key`, and `streams` / `write` on `source:<id>` | `cluster`, then `source` |
| Direct source (`es-otlp`, `bulk`, `es-prometheus-remote-write`), not in technical preview | `write` and `auto_configure` on `*` | `manage_own_api_key`, and `write` and `auto_configure` on `*` | `cluster`, then `index` |
| Local Elasticsearch destination | `create_doc` and `auto_configure` on the destination's targets (see "Destination targets") | `manage_own_api_key`, and `create_doc` and `auto_configure` on each target | `cluster`, then `index` with `missingPatterns` |

For a managed source `my-otlp`:

```json
POST /_security/user/_has_privileges
{
  "cluster": ["manage_own_api_key"],
  "application": [{ "application": "streams", "privileges": ["write"], "resources": ["source:my-otlp"] }]
}

POST /_security/api_key
{
  "name": "stream-source-my-otlp",
  "role_descriptors": {
    "streams_source_writer": {
      "applications": [{ "application": "streams", "privileges": ["write"], "resources": ["source:my-otlp"] }]
    }
  },
  "metadata": {
    "managed_by": "streams-sources",
    "source_id": "my-otlp",
    "source_type": "otlp",
    "source_resource": "source:my-otlp",
    "streams_unit_id": "default"
  }
}
```

For an Auto destination `es-out` sending every signal (other destinations send their own targets):

```json
POST /_security/user/_has_privileges
{
  "cluster": ["manage_own_api_key"],
  "index": [{ "names": ["logs-*-*", "metrics-*-*", "traces-*-*"], "privileges": ["create_doc", "auto_configure"] }]
}

POST /_security/api_key
{
  "name": "streams-destination-es-out",
  "role_descriptors": {
    "streams_destination": {
      "indices": [{ "names": ["logs-*-*", "metrics-*-*", "traces-*-*"], "privileges": ["create_doc", "auto_configure"] }]
    }
  },
  "metadata": { "managed_by": "streams", "streams_destination_id": "es-out", "streams_unit_id": "default" }
}
```

- **Managed source key:** no Elasticsearch access. Managed Inputs checks it with `_has_privileges` for `streams` / `write` on its own source.
- **Direct source key:** not in technical preview. Broad on purpose until Sources can configure target indices.
- **Destination key:** writes only to its targets. Remote Elasticsearch and S3 use credentials the user enters, so there is no key.
- **On failure:** the source flyout disables "Generate API key" and names the missing privilege. Creating a destination fails and names the missing patterns.
- **Registry:** keys are recorded in the server-only `api_keys` attribute of `streams-configuration`, updated with version-checked partial updates (a `PUT` that sets it gets a 400). A key recorded before the first save creates a `key_only: true` stub, which `GET` treats as 404 and republish skips. A failed first publish also rolls back to a stub.
- **Revocation:** Kibana revokes as itself (`invalidateAsInternalUser`) on the source key `DELETE` route and on a unit `PUT`. A `PUT` never revokes a key a secret of the saved unit holds. It revokes at once a stored key the save drops: the key of a removed destination (with the keys it replaced earlier) or of one whose id or type changed, and a key replaced by one sent in the request. When a destination's targets or credential name change, the `PUT` mints a new key, and collectors on the previous config can finish with the replaced one. A replaced key stays valid for at least one hour. The first successful save after that hour revokes it. With no later save the key stays active. The hour counts from the destination's newest key (`REPLACED_API_KEY_RETIREMENT_PERIOD_MS`), so another key change inside it moves the revocation later. A save also does not revoke a destination key no stored secret held before the key is an hour old. Source keys use the 10 minute grace period (`PENDING_API_KEY_GRACE_PERIOD_MS`). The hour must stay longer than the 30 minute republish interval. A `PUT` whose write fails, or whose publish the distributor refuses with a 4xx, tries to revoke the keys it minted, and a key it cannot revoke stays in the registry. Any other publish failure keeps them, because the distributor may run them. A `PUT` answers 409 and writes nothing when another save revoked a registered key it stores or rotated a stored credential it reuses. A narrow race can still store a revoked key (elastic/ingest-dev#10311). Keys that aren't confirmed revoked stay in the registry, and the `PUT` answers `api_keys_may_remain: true`. Every V2 `all` user can list and revoke every key.

### Destination targets

Index privileges are on the targets of a local Elasticsearch destination, which depend on its configuration. The key and the privilege checks use the same targets (`getSignalTargetsWritePatterns` in `@kbn/streams-schema`). For each signal the destination sends, the first of these that is set wins:

1. `index`: that index. A metrics `index` also covers the data stream Prometheus remote write lands in (`getPrometheusDataStream`): `metrics-<dataset>.prometheus-<namespace>`, or `metrics-generic.prometheus-default` when the name doesn't split.
2. `write_patterns`: those patterns.
3. Neither: the Auto pattern `<signal>-*-*` (`logs-*`, `metrics-*` and `traces-*` for docs).

| Destination mode in the create form | Unit config per signal | Targets, for example |
| --- | --- | --- |
| Auto, all signals | No `index` and no `write_patterns` | `logs-*-*`, `metrics-*-*`, `traces-*-*` |
| Auto with custom write patterns | `write_patterns`, shaped `<signal>-<dataset>-<namespace>`, where either part may contain `*` | `logs-billing-*` for logs only |
| Static index | `index`, shaped `<signal>-<dataset>.otel-<namespace>` with no wildcards | `logs-app.otel-default`, `metrics-app.otel-default`, `metrics-app.prometheus-default` |

The create form enforces those shapes. The unit `PUT` rejects (400) a new or changed logs, metrics or traces `index` on an `elasticsearch` or `remote_elasticsearch` destination with any other shape, because the exporter writes in OTel mapping mode and only `*.otel-*` data streams have its templates. The docs `index` is free-form. Anything else a unit written with the API contains is left to the config distributor.

- A wildcard target needs a role covering every name it could match. `logs-*` covers `logs-*-*`; `logs-billing-*` doesn't, so that user can't create an Auto destination.
- Grant write (`create_doc`, `auto_configure`) and read (`view_index_metadata`, `read`, `monitor`, `read_failure_store`) on the same names, covering the union of the targets the user manages. Otherwise they can create destinations whose indices they can't see.
- The key covers the targets of the last save. The `PUT` mints a new one when they change.
- `_resolve_indices`, and the indices table and index count built on it, list only the indices the destination wrote to in the page time range, not every index its targets match. They come from `streams.destination.items` grouped by `db.collection.name`, and an index is listed when its `success` items less its `failure_store: used` items are above zero. `metrics-streams.otel-default` is never listed.
- Each listed index carries that difference as `documents`, and `ingestion_rate` as `documents` per second over the range. The table's Docs written and Ingestion columns show them, so other writers to a shared data stream, such as another destination, aren't counted. Storage, quality, health and retention are of the whole index.
- The flyout of a local Elasticsearch destination shows its delivery from the same metrics, as for S3 and remote Elasticsearch, with totals above it. Docs written is the sum of the listed indices' `documents`, so it adds up with the table. It can be lower than the delivery chart, because an index that was deleted since, or that the user can't see, isn't listed. Peak delivery rate is the busiest bucket of the delivery series. Storage size is of the listed indices.

### Non-admin V2 managers

`admin` already has everything. No other predefined role can mint keys (see "Known gap: minting keys"), so grant:

| Privilege | What it enables | Without it |
| --- | --- | --- |
| Kibana Streams V2 `all` | Editing the map, and every V2 route | The map is read-only |
| Cluster `manage_own_api_key` | Minting any key | No source or destination key (`failure: 'cluster'`) |
| `streams` / `write` on `source:*` | Managed source keys. Use `source:<id>` to limit the user to specific sources. | No managed source key (`failure: 'source'`) |
| `create_doc`, `auto_configure` on the destination targets | Destination keys | Creating a local Elasticsearch destination fails (`failure: 'index'`) |
| `view_index_metadata` on the destination targets | The destination indices table and the index page | The indices the user can't see are missing |
| `read` on the destination targets | Document counts and ingest rate charts | Empty counts and charts |
| `read` on `metrics-streams.otel-default` | Unit `_stats` on the map | `_stats` fails as `forbidden` |
| `monitor` on the destination targets | Storage size and ingestion cards on the index page | The cards report missing privileges |
| `read_failure_store` on the destination targets | Failed-document counts and data quality | Failed documents and quality show as unknown |

Direct source keys (not in technical preview) would also need `write` and `auto_configure` on `*`.

`logs-*`, `metrics-*` and `traces-*` cover every target the create form can produce, plus `metrics-streams.otel-default`. The exception is a Fixed docs index, which can have any name. To narrow a user, use their destinations' targets instead (see "Destination targets") and keep `read` on `metrics-streams.otel-default`.

The `streams` application privilege can only be set with the Elasticsearch role API, because the Kibana role API only writes `kibana-.kibana`. Serverless accepts it since [elasticsearch-serverless#7570](https://github.com/elastic/elasticsearch-serverless/pull/7570). One role, as used by the Scout specs:

```json
PUT /_security/role/streams_v2_manager
{
  "cluster": ["manage_own_api_key"],
  "indices": [
    {
      "names": ["logs-*", "metrics-*", "traces-*"],
      "privileges": ["read", "view_index_metadata", "monitor", "read_failure_store", "create_doc", "auto_configure"]
    }
  ],
  "applications": [
    { "application": "kibana-.kibana", "privileges": ["feature_streamsV2.all"], "resources": ["*"] },
    { "application": "streams", "privileges": ["write"], "resources": ["source:*"] }
  ]
}
```

Alternatively, split it: a Kibana role with `"feature": { "streamsV2": ["all"] }`, plus an Elasticsearch role with the rest. Editing a role in Kibana keeps the `streams` privilege.

To check a user, call these as that user. Both answer `{ "canCreate": true, "failure": "none" }` when the user can mint:

- `GET /internal/streams/sources/api_key/privileges?sourceId=<id>&sourceTypeSlug=otlp`
- `POST /internal/streams/destinations/api_key/privileges` with `{ "patterns": [<destination targets>] }`

### Known gap: minting keys

`editor` gets V2 `all`, so it can edit and save the map, but it can't mint keys. The Serverless role (in `elasticsearch-controller`, mirrored in `kbn-es/src/serverless_resources/project_roles/<type>/roles.yml`) has:

- no `manage_own_api_key` (Observability cluster privileges are `read_project_routing` and `monitor_inference`);
- no `streams` application privilege;
- index `read` only.

#### Managed source keys

These need the same grant in every project (`manage_own_api_key`, `streams` / `write` on `source:*`), so a predefined fix is possible after technical preview:

1. **Add them to `editor`** in `elasticsearch-controller`, and mirror the change in `kbn-es`. Cluster privileges can't be scoped, so every editor could create API keys of any kind through Elasticsearch. Those keys are capped at the editor's privileges, but they can outlive the editor's access. This needs security and controller sign-off.
2. **Mint as `kibana_system`**, as revocation already does. V2 `all` becomes the only gate. `kibana_system` needs `streams` / `write` on `source:*`, an Elasticsearch change like [elasticsearch#155890](https://github.com/elastic/elasticsearch/pull/155890), and Kibana must record the requesting user. This is the "provisioning service mints" option in [ingest-dev#9168](https://github.com/elastic/ingest-dev/issues/9168).

#### Destination and direct source keys

These need write on the specific indices they target. Those are open-ended (any pattern once `_bulk` support lands, and `*` today for direct sources) and differ per customer, so a predefined grant can't name them in advance. It would have to be write on `*`:

- **On `editor`:** every editor could write to every index.
- **On `kibana_system`, minting as Kibana:** keys are no longer capped at the user's privileges. Any V2 `all` user, which includes every editor, could write anywhere. Checking as the user first still leaves Kibana as the only safeguard.

So these keys stay capped at the user's own index privileges. Non-admin managers need a custom role granting write on their specific indices (see "Non-admin V2 managers").

## Map saved objects (WIP)

`streams-configuration` and `streams-ui-metadata` are work-in-progress types registered **conditionally** ([Scenario B](https://www.elastic.co/docs/extend/kibana/key-concepts/saved-objects/validate#saved-objects-wip-types-scenario-b)): only when `xpack.streams.canvas.enabled` is `true`. They are absent from Serverless / CI / production while the flag stays off, so model version 1 can still change.

Important consequences:

- Types are `hidden: true`. They do **not** appear in Stack Management → Saved Objects.
- Both types are `namespaceType: 'multiple'` and are written with `initialNamespaces: ['*']`, so every space sees the same unit. That matches config-distributor `PUT /v1/units/default` (one unit per cluster). `multiple-isolated` would hide the object from other spaces while still using a globally unique id, so a second space would 404 then collide.
- Only `unit_id` is mapped (`keyword`). The configuration saved object id is the unit id (`default` in v1). Do not add mappings unless you actually need to filter/sort on that field; mappings cannot be removed later.
- `streams-configuration` is an Encrypted Saved Object. `secrets` is encrypted at rest. `unit_id` and `sealed_credentials` are in AAD, so the cache stays readable but is authenticated: editing or swapping a cached blob makes `secrets` fail to decrypt, and the next save fails before anything is sent. `unit` is **not** in AAD (canvas edits would re-encrypt on every save). Always overwrite the full document, and do not `soClient.update` encrypted or AAD attributes. The one exception is `api_keys` (neither encrypted nor in AAD), which is updated on its own (see "API keys").
- v1 uses a single unit id: `default` (`STREAMS_DEFAULT_UNIT_ID`).
- Unit PUT order: expected revision check → remote Elasticsearch check → seal credentials, with a placeholder for each destination key to mint → distributor validate → mint and record those keys, then seal them → configuration SO, written only over the version it read → distributor publish → UI metadata. A stale revision found by the first read, a rejected remote or a validation failure writes nothing and mints nothing. A later authored or credential change is found when the PUT reads again, which happens after minting or after a version conflict on the write. A version conflict can come with no minting. The PUT then answers 409, does not replace the authored unit and does not publish it. If it minted, minting already recorded those keys in the registry, so that save did write there. It tries to revoke them, and revocation is best effort. A publish failure rolls back the configuration SO (including decrypted `secrets` and `sealed_credentials`). See "Revisions and concurrent saves" for what the rollback can still replace.
- `streams:republish-units` re-sends every stored unit every 30 minutes and re-seals after a key rotation. See "Republish and key rotation".
- Without `xpack.streams.distributor.url`, unit PUT fails with a 503 ("streams-config-distributor URL is not configured"). There is no offline mode.
- PUT requires `xpack.encryptedSavedObjects.encryptionKey` (`canEncrypt`). Dev mode configures a static key automatically.

### Revisions and concurrent saves

GET and a successful PUT return `revision`: the lowercase hex SHA-256 of the stable JSON of the authored `unit` (`server/lib/saved_objects/unit_revision.ts`). Array order counts, so reordering sources, destinations or pipeline steps gives a new revision even when the review shows no change. The layout (`ui_metadata`), `secrets`, `sealed_credentials`, the API key registry and `first_published_at` are not part of it. A secret-only save, a key generated for a source or the first publication stamp keep the revision. No document and a key-only document have no revision (`null`). A stored empty unit has a real one.

A PUT with `expected_revision` checks it against the stored revision right after it reads the document, before it uses stored credentials. Every later read before the write checks it again. The write is conditional on the saved object version it read, and a first write fails when a document appeared meanwhile. After such a version conflict the PUT reads again: a changed unit gets the `unit_changed` 409 (see "Unit APIs"), and a document whose unit did not change (for example a key recorded meanwhile) is written again. Without `expected_revision` the PUT replaces whatever is stored.

The revision leaves credentials out, so a rotation passes it. When a guarded PUT reads again, after minting or after a version conflict (which needs no minting), it also compares the credentials it took from the stored document with the ones stored now, using the decrypting read. If another save changed one, the PUT answers 409, does not replace the authored unit and does not publish it, because it would write the old value back. Keys it minted may already be in the registry, and it tries to revoke them on a best effort basis. That 409 has no `unit_changed` code and offers no Save anyway. A credential the request sends is the caller's choice and is saved, and a stored credential the unit no longer references is dropped. A recorded key, the first publication stamp or a re-seal of the same value is not a credential change. A PUT without `expected_revision` does not run this check. Map polling does not see a credential-only change either, so the user learns of it only from this 409.

The Map, Sources and Destinations screens send the revision they loaded or last saved with every save and never save without one. The Map checks the stored revision every 30 seconds while it is visible and idle, and right away when the tab becomes visible again. It does not check while the tab is hidden, while the Map loads, saves, reloads or discards, or while the review is open. A changed revision shows a warning and leaves the draft as it is. In the review, Save anyway sends the revision the warning showed, once. A newer save gets another 409 and needs another confirmation. Sources and Destinations show the 409 message and need a refresh of the table or a page reload.

Limitations:

- Only cooperating writers are protected. A PUT without `expected_revision` (YAML, the dev CLI, Dev Tools JSON without the field) and `POST /internal/streams/unit/{id}/_reset` still replace or remove the stored unit.
- The layout is stored in its own saved object and stays last write wins.
- A failed publish rolls back to the document the PUT read first. When another save landed between the write and the rollback, the rollback can still replace that newer save.
- API key lifecycle is not serialized with saves. A key can be invalidated before the registry drops it. A publish that timed out may have reached the distributor even though Kibana rolled back, and a late publish can arrive after a newer one.
- GET can see a write before its publish has finished. If that publish fails and rolls back, the next check sees the earlier revision again, so the Map keeps checking after a warning. A rollback that fails itself needs a separate recovery.

### Credentials

Plaintext secrets live in the configuration SO `secrets` map (`{ "<name>": "<value>" }`), never inside `unit`. The unit references a credential by name with a config value of exactly `{ "credential": "<name>" }`, as the streams-spec credential contract defines. A plain string value is never a reference.

Names follow the unit identifier grammar (`^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`, at most 256 characters). The same name is the reference, the key in `secrets`, and the `credentials[].name` sent to the distributor. The UI convention is `<nodeId>-<field>` with `_` turned into `-`, for example `s3-archive-secret-access-key`. That convention can collide (`a-b` + `c` and `a` + `b_c` both give `a-b-c`), so the UI must check before saving. Two nodes that reference the same name share one secret. The S3 destination modal writes `{ credential: <id>-access-key-id }` and `{ credential: <id>-secret-access-key }` into the node and sends both plaintext values in `secrets` on the same PUT.

The remote Elasticsearch destination modal does the same with one key: it writes `{ credential: <id>-api-key }` into the node and sends the user's key in `secrets`. Kibana never mints or revokes that key.

The local Elasticsearch destination modal writes `{ credential: <id>-api-key }` into the node and sends no secret. The unit `PUT` mints the key (see "API keys").

A JSON envelope that stores a secret references it from the node and sends the value next to the unit:

```json
{
  "unit": {
    "destinations": [
      {
        "id": "es-1",
        "type": "elasticsearch",
        "supported_telemetry": ["logs"],
        "config": [{ "name": "api_key", "value": { "credential": "es-1-api-key" } }]
      }
    ]
  },
  "secrets": { "es-1-api-key": "<plaintext>" }
}
```

| Layer | What is stored |
| --- | --- |
| Unit YAML / `unit` attribute | `{ credential: <name> }` reference only |
| SO `secrets` (ESO) | Plaintext, encrypted at rest with Kibana's ESO key |
| SO `sealed_credentials` (plain, in ESO AAD) | `{ name, target, ciphertext }` from the last save, reused while nothing changed |
| Distributor `PUT /v1/units/{id}` and `POST /v1/units/validate` | Authored `unit_yaml` + `credentials: [{ name, ciphertext }]` |

`GET /internal/streams/unit/{id}` omits `secrets` and `sealed_credentials`. Canvas saves that omit `secrets` keep the stored bag. A PUT that includes `secrets` **merges** those keys onto what is stored instead of replacing them, because the UI only sends newly entered values.

Only top-level config entries of sources, processors, and destinations are scanned for references. A PUT fails with 400 when its `secrets` contains a name nothing references, or when a reference has neither a request nor a stored secret, except the `api_key` of a local Elasticsearch destination, which the PUT mints. Stored secrets and their blobs that are no longer referenced are dropped on every PUT.

Each `ciphertext` is `v1.<kid>.<iv>.<ct>`. `kid` names the key from `current-kid` in `xpack.streams.encryptionKey.path` (the mount of the project-controller `streams-encryption-key` Secret). `iv` is 12 random bytes and `ct` is the AES-256-GCM ciphertext with its 16-byte tag, both base64url without padding. The AAD is the UTF-8 `target_id`, which Kibana reads from the DNS SAN of `xpack.streams.distributor.ssl.certificate` exactly as the distributor does, so a blob only opens for the target it was sealed for.

Kibana seals once per save and sends the same `credentials` to validate and publish. It reuses a stored blob while its kid, target and plaintext are unchanged (re-sending the same value counts as unchanged), so a no-op save keeps `config_hash` and does not roll the collector. `config_hash` follows the distributor docs: SHA-256 of the YAML bytes, plus a newline and the JSON array of `[name, ciphertext]` pairs sorted by name when there are credentials.

A save with secrets fails with 503, and nothing is written, when:

- `xpack.streams.encryptionKey.path` is not set,
- `current-kid` is unreadable or not in the kid grammar (`^[A-Za-z0-9_-]{1,64}$`),
- something has to be sealed (new or changed value, new kid or target) and its key file is missing or not 32 bytes,
- no `target_id` resolves: the client certificate has no supported SAN, or no certificate is configured and `xpack.cloud.serverless.project_id` is not set.

To get a local key directory:

```bash
KID="$(date -u +%Y%m%d_%H%M%S)_$(openssl rand -hex 4)"
mkdir -p /tmp/streams-encryption-key
printf '%s' "$KID" > /tmp/streams-encryption-key/current-kid
openssl rand 32 > "/tmp/streams-encryption-key/streams-encryption-key.$KID"
```

Without a client certificate (a local fake distributor), set `xpack.cloud.serverless.project_id` explicitly in `kibana.dev.yml` (identifier grammar, at most 32 bytes). The UIAM dev path in `src/cli/serve/serve.js` defaults it to `abcdef12345678901234567890123456`, but not every local start goes through that path.

#### Republish and key rotation

The task type `streams:republish-units` is always registered. When `xpack.streams.canvas.enabled` and `xpack.streams.distributor.url` are both set, it runs every 30 minutes and once after Kibana starts. Otherwise Kibana removes the scheduled task on start, and a run that still starts does nothing. For each stored unit it runs the same credential preparation as a save, with the stored secrets as input.

- Same kid and target: the stored blobs are reused and the task only sends `PUT /v1/units/{id}` again, without validate or an SO write. The distributor answers `unchanged`. This is the periodic re-issue the distributor expects, and it recreates a missing `StreamUnit`.
- New kid, or new target (read from the client certificate at startup): the task re-seals, validates, writes the SO with the version it read, and publishes. If the PUT fails, times out or Kibana stops, the re-seal stays and the next run only sends the PUT. A rollback would roll the collector twice when a timed-out PUT was in fact applied.
- Right before the PUT the task reads the version again. If a user save landed in between, it skips the unit.
- Errors are logged per unit, and the next run is the retry. A missing or unreadable key, an unset `xpack.streams.encryptionKey.path` or a missing target id (all 503) is logged at error, because only an operator can fix it. So is a document from an earlier build whose cached blobs are not in the AAD, which keeps failing until `POST /internal/streams/unit/<id>/_reset`. Distributor and network errors are logged at warn, and a request cut off by a stop or timeout at debug.

A save can still race a task PUT in either direction. The distributor briefly holds the older unit, or the save gets a 409 from the distributor and rolls back. Every run sends the stored document again, so the distributor converges on the next sweep. An ordering token on the PUT is a spec follow-up.

The task uses `getUnsafeInternalClient`, which keeps the encrypted saved objects extension, so a re-seal stores `secrets` encrypted.

To check a rotation locally, write a new key file, then point `current-kid` at it:

```bash
KID2="$(date -u +%Y%m%d_%H%M%S)_$(openssl rand -hex 4)"
openssl rand 32 > "/tmp/streams-encryption-key/streams-encryption-key.$KID2"
printf '%s' "$KID2" > /tmp/streams-encryption-key/current-kid
```

Restart Kibana or wait for the next run. The log shows `Re-sealed credentials of Streams unit [default] and republished it`.

### Reset map saved objects

Dev only. These types are `hidden: true`, so they do not appear in Stack Management and Cloud Console cannot search `.kibana`. Reset through the unit API:

```
POST kbn:/internal/streams/unit/default/_reset
```

That revokes every API key in the unit's registry, then deletes the configuration and UI metadata saved objects (shared by every space). `GET kbn:/internal/streams/unit/default` then 404s until the next PUT, which creates a fresh pair. Idempotent if nothing is stored. Does not notify config-distributor. Requires V2 manage. The reset ignores revisions: an open Map warns on its next check, and its next save gets a 409 with `current_revision: null`.

## Unit APIs

`PUT /internal/streams/unit/{id}` accepts two content types:

| `Content-Type` | Body |
| --- | --- |
| `application/json` | `{ unit, ui_metadata, secrets?, expected_revision? }` envelope (Map / Dev Tools). |
| `application/yaml` (also `text/yaml`, `application/x-yaml`) | The authored unit document itself (`sources` / `destinations` / `pipelines`). Do **not** wrap it in `{ unit: … }` and do **not** jsonify it first. YAML cannot set `ui_metadata`, `secrets` or `expected_revision`. Stored map layout and secrets are kept (stale node metadata is still pruned), and the save is unconditional. |

`GET /internal/streams/unit/{id}` answers `{ unit, ui_metadata, revision }`, or 404 when no unit is stored. A successful PUT returns `{ acknowledged: true, revision }` with the revision of the unit it stored. When config-distributor validate succeeds and includes compiled OpenTelemetry collector YAML, the response also has `compiled_config`, unless the PUT minted a destination key. Without `xpack.streams.distributor.url`, the PUT fails with 503 and nothing is stored. If the unit published but the canvas layout write failed, the response still has `revision` and includes `ui_metadata_not_persisted: true`.

`expected_revision` makes a JSON PUT conditional (see "Revisions and concurrent saves"):

| `expected_revision` | The PUT stores the unit when |
| --- | --- |
| Omitted | Always. YAML, the dev CLI and JSON clients that predate the field save unconditionally. |
| `null` | No unit is stored: no document, or a key-only one. |
| A revision (64 lowercase hex characters) | The stored unit has that revision. |

Any other value is a 400. A stale revision found by the first read gets a 409 before the PUT checks remotes, seals, validates, mints, writes or publishes. A change found only when the PUT reads again, after minting or after a version conflict on the write, also gets a 409. The PUT does not replace the authored unit and does not publish it. If it minted first, key registration already happened, and the PUT tries to revoke those keys. Revocation is best effort. A credential change found this way is a 409 with no `unit_changed` code (see "Revisions and concurrent saves"). The 409 also applies when the request's unit equals the stored one, because the same unit says nothing about the credentials sent with it:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "message": "The saved Map has changed. Reload the page and try again.",
  "attributes": {
    "data": { "code": "unit_changed", "current_revision": "<revision, or null when no unit is stored>" }
  }
}
```

Other 409s, for example a key revoked meanwhile or a credential rotated meanwhile, have no `unit_changed` code and offer no Save anyway.

Each new remote Elasticsearch destination, and each one whose endpoint or key changed, gets an empty `POST <endpoint>/_prometheus/api/v1/write` with its key before anything is stored. The PUT fails with 400 and stores nothing when:

- the endpoint is not `https://` on a host ending in `.elastic.cloud`, `.elastic-cloud.com` or `.cloud.es.io`, or has credentials, a query or a fragment
- the key is missing or has whitespace, control or non-ASCII characters
- the save has more than 10 such remotes
- the remote answers with a 4xx other than 408 or 429
- anything other than a remote destination's `api_key` references the credential of a remote destination's `api_key` (a local destination, a source, a processor or another entry name), even with the key in the request. Remote destinations can share one.
- the request does not send the key again, but the stored key would go to another cluster or another remote destination, or something references it after its remote destination was removed or retyped. `_validate` answers the same 400.

When the remote answers with 3xx, 5xx, 408 or 429, times out or can't be reached, the unit is saved and the response includes `remote_destinations_unverified: [{ destination_id, host, reason, status? }]`, with `reason` one of `unexpected_status`, `timeout` or `unreachable`.

`POST /internal/streams/unit/{id}/_validate` takes the `PUT` body and runs the same checks and distributor validation. It never writes, publishes or mints. When the save would mint a destination key, it checks the user's privileges with `_has_privileges` as the user and answers 403 like the `PUT` without them. It answers `{ valid, diagnostics, remote_destinations_unverified?, unit_changed?, current_revision? }`, or the error the `PUT` would answer. It passes the request's abort signal to the remote check, so a closed request stops it. The `PUT` check runs without it. It takes `expected_revision` like the `PUT` but never answers 409 for it. When the stored revision differs, valid and invalid verdicts add `unit_changed: true` and `current_revision`. Both are omitted when the revision matches or the request has no `expected_revision`.

### JSON envelope (Map)

```
PUT kbn:/internal/streams/unit/default
Content-Type: application/json
{
  "unit": {
    "sources": [
      { "id": "otlp-input", "type": "otlp", "supported_telemetry": ["logs", "traces"] }
    ],
    "processors": [
      {
        "id": "add-environment-tag",
        "type": "add_fields",
        "supported_telemetry": ["logs", "traces"],
        "config": [
          {
            "name": "fields",
            "value": [
              {
                "action": "upsert",
                "location": "resource",
                "name": "env",
                "value": "prod"
              }
            ]
          }
        ]
      }
    ],
    "destinations": [
      { "id": "debug-out", "type": "debug", "supported_telemetry": ["logs", "traces"] }
    ],
    "pipelines": [
      {
        "id": "main",
        "supported_telemetry": ["logs", "traces"],
        "config": [
          { "name": "sources", "value": ["otlp-input"] },
          { "name": "processors", "value": ["add-environment-tag"] },
          { "name": "destinations", "value": ["debug-out"] }
        ]
      }
    ]
  },
  "ui_metadata": {
    "nodes": {
      "otlp-input": { "x": 0, "y": 0 },
      "add-environment-tag": { "x": 240, "y": 0 },
      "debug-out": { "x": 480, "y": 0 },
      "stale-node": { "x": 999, "y": 999 }
    }
  }
}

GET kbn:/internal/streams/unit/default

POST kbn:/internal/streams/unit/default/_reset
```

This PUT saves unconditionally. To save only over the unit you read, add `"expected_revision"` next to `"unit"` with the `revision` from the GET, or `null` when the GET answered 404. For an empty stored unit the GET answers:

```json
{
  "unit": { "sources": [], "destinations": [], "pipelines": [] },
  "ui_metadata": {},
  "revision": "<64 lowercase hex characters>"
}
```

### YAML unit document (`curl`)

Internal routes need `kbn-xsrf` and `x-elastic-internal-origin`. Set `Content-Type: application/yaml` and send the file with `--data-binary` (not `-d`, which urlencodes).

Kibana does not insert a default unit yet. Seed a local environment with a source, destination, and pipeline by putting `good-unit.yaml`. Otherwise you'll get an error about the unit not containing the three of these things:

```yaml
sources:
  - id: nop-input
    type: nop
    supported_telemetry: [logs]
destinations:
  - id: debug-out
    type: debug
    supported_telemetry: [logs]
pipelines:
  - id: main
    supported_telemetry: [logs]
    config:
      - name: sources
        value: [nop-input]
      - name: destinations
        value: [debug-out]
```

`broken-unit.yaml` (unknown destination type — distributor 400 when URL is set):

```yaml
sources:
  - id: nop-input
    type: nop
    supported_telemetry: [logs]
destinations:
  - id: es-prod
    type: elasticsearch
    supported_telemetry: [logs]
pipelines:
  - id: main
    supported_telemetry: [logs]
    config:
      - name: sources
        value: [nop-input]
      - name: destinations
        value: [es-prod]
```

```bash
# Expect 400 + distributor diagnostics
curl -sS -X PUT "$KIBANA_URL/internal/streams/unit/default" \
  -u elastic_serverless:changeme \
  -H 'kbn-xsrf: true' \
  -H 'x-elastic-internal-origin: kibana' \
  -H 'Content-Type: application/yaml' \
  --data-binary @broken-unit.yaml

# Expect 200 `{ "acknowledged": true, "revision": "...", "compiled_config": "..." }` when distributor is configured
curl -sS -X PUT "$KIBANA_URL/internal/streams/unit/default" \
  -u elastic_serverless:changeme \
  -H 'kbn-xsrf: true' \
  -H 'x-elastic-internal-origin: kibana' \
  -H 'Content-Type: application/yaml' \
  --data-binary @good-unit.yaml
```

Unit writes require a running config-distributor. Validation calls `POST /v1/units/validate` ([ingest-dev#9430](https://github.com/elastic/ingest-dev/issues/9430)) and falls back to the pre-rename `POST /v1/validate` when the distributor answers 405. Invalid units return 400 with `{ valid: false, diagnostics }` and are not written. When `xpack.streams.distributor.url` is unset, Kibana warns once at startup, does not call the distributor, and does not store the unit (HTTP 503).

The distributor (via `transpiler.Compile()`) is the authority on whether a unit is valid. The unit HTTP routes do not schema-check the document.

Each `diagnostics[].path` is an RFC 6901 JSON Pointer into the document that was validated, for example `/pipelines/0` or `/processors/0/config/0` for a unit and `/config/0` for a single component. The transpiler currently reports no deeper than the config entry.

## Component catalogue APIs

The processing flyout builds its processor forms from the distributor's component catalogue. Both routes need `observability:streamsEnableCanvas` and a running distributor. `GET` needs Streams V2 `read` and `_validate` needs V2 `all`. Without `xpack.streams.distributor.url` they answer 503 and the flyout shows an error instead of a processor list.

```
GET  kbn:/internal/streams/components
POST kbn:/internal/streams/components/_validate
```

- `GET /internal/streams/components` proxies `GET /v1/components`. The server keeps one in-memory copy per Kibana process, serves it for 60 s without asking, then revalidates it with the distributor's `ETag` (`If-None-Match`, 304); concurrent callers share one upstream request. The response carries the same ETag and `cache-control: private, max-age=60, stale-while-revalidate=86400`, so the browser reuses it for a minute and revalidates with Kibana after that (Hapi answers the 304). A distributor failure answers the cached copy with `x-streams-catalogue-stale: true`, `no-cache` and no ETag (a 304 on it after recovery would leave the stale marker in the browser's copy), and the distributor is retried once per 60 s window rather than on every request, so an unresponsive one does not cost a request timeout per flyout open; the flyout shows a warning with a retry, which bypasses the browser cache. Staleness after a distributor deploy is at most about two minutes. The browser refetches on every flyout open and keeps the last catalogue of the app session visible while that runs. A catalogue whose `schema_version` is not in `SUPPORTED_COMPONENT_CATALOGUE_SCHEMA_VERSIONS` (`@kbn/streams-schema`) puts the flyout into read-only mode with a warning; a processor type that is listed but has no usable definition is shown locked.
- `POST /internal/streams/components/_validate` takes `{ kind: 'processor', component }` (JSON, bounded) and proxies `POST /v1/components/validate` as YAML. It answers `{ valid, diagnostics }`; the flyout calls it before committing a processor, highlights the fields the diagnostic pointers name, blocks the commit on errors, shows warnings from a valid check and commits only when the user continues, and commits with a notice when the distributor is unreachable (502/503/504).

The local snapshot `streams_app/public/services/component_catalogue/catalogue_snapshot/components_v1.json` is a test, Storybook and Scout fixture only. Scout UI specs mock both routes through `streams_app/test/scout/common/ui/fixtures/component_catalogue_mocks.ts`.

Scout specs for V2 live in `test/scout_streams_v2/` (`streams` for API, `streams_app` for UI). That directory name selects the `streams_v2` config set, which boots Kibana with `xpack.streams.canvas.enabled=true`. V2 ships only on Serverless, so the set and the specs target Serverless Observability (complete) only. `v2_privileges.spec.ts` in each holds the privilege tests. Scout gives each test user one role, so both log in as a non-admin V2 manager with the one-role form from "Non-admin V2 managers".

## Preview APIs

The preview shows the records that reach a processing node and what the node's processors do to them. Both calls go to the pipeline preview service (`streams-pipeline-preview`), which runs next to the distributor. The contract is the streams-spec decision [Pipeline preview API and execution](https://github.com/elastic/streams-spec/blob/main/docs/decisions/2026-11-17-pipeline-preview-api-and-execution.md). The processing flyout of the Map calls both (`streams_app/public/components/stream_processing_flyout/preview`, see "The preview in the processing flyout" below); while the service can do neither, the flyout is built and tested on a fixture client (`streams_app/public/services/unit_preview_client/fixture_unit_preview_client.ts`, Storybook `streams/processing/SamplePreviewPane`, `streams/processing/ProcessorCard`, `streams/processing/RecordDiffPanel`, and `streams/processing/ProcessingPreview` for the list and the pane together).

```
POST kbn:/internal/streams/unit/{id}/_sample
POST kbn:/internal/streams/unit/{id}/_simulate
```

Both need `observability:streamsEnableCanvas` and Streams V2 `all`, like saving a unit. Kibana adds no logic of its own: it checks the request, forwards it to `POST /v1/units/{id}/preview/sample` or `POST /v1/units/{id}/preview/simulate`, and returns the service's answer. The draft does not have to be saved, and no saved object is read.

- **Body (JSON).** `unit` is the draft, as in the unit `PUT` envelope. `node` is `{ pipeline, route? }`; leave `route` out for the pipeline's own processors. `signal` is one of `logs`, `docs`, `metrics` or `traces`.
- **`_sample`** adds `limit` (1 to 500; the service returns 100 without it) and `cursor`. Its body can be up to 4 MiB.
- **`_simulate`** adds `records` (at most 1,000, as `_sample` returned them) and `output_at: { step }`. Its body can be up to 8 MiB.
- **What Kibana sends.** The draft as `unit_yaml`, serialised like a publish, and never credentials. The service reads the target from Kibana's client certificate.
- **Size and depth.** Kibana checks the size of the body it receives. The service checks the one Kibana sends, where the draft is YAML inside a JSON string, so a body just under the limit can still get the service's `413`. `unit` can nest at most 128 levels of objects and arrays; deeper is a `400`. A record can nest at most 512 levels, itself included, which is more than a hundred maps inside each other in a log body. The record limit is higher because a record `_sample` returned has to be accepted back; one that is deeper still cannot be simulated.
- **Types.** The request schemas and the response types are in `common/unit_preview.ts`. The response is not checked: it is whatever the service answers.

The service is configured with `xpack.streams.preview.url`. The client presents the certificate of `xpack.streams.distributor.ssl.*`, so there are no TLS settings of its own. In a cluster the service is at `https://streams-pipeline-preview-service.streams-pipeline-preview.svc.cluster.local`. It is not part of the local Tilt setup, and its endpoints answer `501` for now, so the routes are covered by unit tests against a mocked service only.

| Kibana answers | When |
| --- | --- |
| `400` with `attributes.data.diagnostics` | The draft does not compile. Same shape as a rejected unit `PUT`, except that the message does not repeat the diagnostics. |
| `400` without diagnostics | Kibana's request checks rejected the request (the message says why), or the service did (`attributes.data.detail` says why). |
| `404` | `observability:streamsEnableCanvas` is off, or the service answered `404`. |
| `429` | The service has no free preview slot for the project. |
| `501` | "The pipeline preview is not available yet." The service is deployed but the call is not implemented. |
| `502` | The service could not be reached, rejected Kibana's client certificate (`401` or `403`), answered `5xx`, or returned a result Kibana cannot read. |
| `503` | `xpack.streams.preview.url` is not set. A `503` of the service itself is answered as `502`. |

Until `xpack.streams.preview.url` is set everywhere, the processing flyout hides the preview pane when `_sample` answers `503`: the first flyout of a page load opens with the pane and drops it when the answer arrives, and later ones open without it and do not call. This is a workaround to remove once the setting is rolled out (`hasPreview` in `streams_app/public/components/stream_processing_flyout/index.tsx`).

A `413` of the service keeps its status. Any other `4xx` of the service (for example `405` or `422`) is answered as `502`.

What the service says in an error can quote the draft or a record, and every error message of a Streams route is reported to analytics. So the message of these errors only names the call and the service's status, and the service's own text is in `attributes.data.detail`, which is not reported.

The service has no API spec yet, so the mapping assumes the distributor's conventions (plain text errors, `{ valid, diagnostics }` on the `400` of an invalid draft). The mapping of the service's answers is in `server/lib/unit_preview/preview_service_errors.ts`. A status only reaches the browser if `createServerRoute` (`server/routes/create_server_route.ts`) also has a case for it; without one Kibana answers `500`. So a new status needs a change in both files.

A call the browser gave up on is not an error of the service: Kibana answers `499` to nobody and reports nothing. The flyout stops a call whenever a newer one replaces it.

### The preview in the processing flyout

The flyout owns one preview (`useFlyoutPreview` in `preview/use_flyout_preview.ts`, over `useUnitPreview`) and shares it between the list of processors and the pane. It runs two state machines, both in `preview/state_management`:

- `unit_sample_machine.ts` samples each signal of the node once. It samples again when the unit as sent changes, compared by content, and on "Refresh sample".
- `unit_simulate_machine.ts` sends the sampled records of the signal on screen with the processors of the flyout, which do not have to be applied to the Map. It keeps one call in flight and stops the older one, tries a `429` again three times, and keeps the last answer per signal.

Sampled records that the list of processors is being simulated on for the first time are not shown until the answer arrives (`isAwaitingFirstSimulate` of `useUnitPreview`): the pane keeps its loading state, so that the table does not get a status column and other first columns a moment after it appeared. They are shown as sampled when there is nothing to simulate, when the call fails or cannot be made, and while a processor is typed into a node that has no answer yet.

What the flyout shows of an answer:

- **Rows.** A record as it leaves the processors, with a status in the first column by the rule of the Classic processing tab (`getRecordStatus` in `streams_app/public/services/unit_preview/simulate_results.ts`). A record that was dropped, or whose output the answer has no room for (`truncated`), stays in the table with the values it was sampled with. A step with the result `too_large` (its output, or that of the step before it, passed the service's limit for one record) says nothing about the record, like `not_run`: it does not count for the status, because the step neither failed nor dropped the record and the limit is the preview's own. A record without an output keeps the values it was sampled with, and the note says why: the answer reached its size limit (`truncated`, and no `too_large` step), the output of the record itself was too large (a `too_large` step), or the service did not give it although nothing was cut (the first version of `simulate`).
- **Columns.** The status, the `detected_fields` of the answer, then the leading columns of the signal. The shared table keeps the columns a user hid or moved, so after that a field a processor adds is offered in the column picker and not shown by itself.
- **Filter.** Above the table, one button per status with how many records have it (`preview/record_status_filter.tsx`), as the outcome filter of the Classic processing tab, with counts where that has percentages. It filters the rows that are given to the table, which has no filter of its own; the columns stay those of all records. The selected status is kept over the answers and given up when no record has it any more.
- **Processor cards.** How many records each processor changed, left as they were, failed on, skipped, dropped, did not see or made too large to preview, and the errors of the step. Changed and unchanged records are counted apart, so a processor that does nothing does not look like one that works. The steps of the answer are matched to the processors by position; when the answer names another processor at a position, no counts are shown.
- **Notes above the table.** Why there is no answer, with a retry where one can help; the diagnostics of a draft that does not compile, split into this node and the rest of the Map; and how many rows are not the output of the processors.

What is simulated, and when (`toSimulatedList` in `preview/simulated_list.ts`):

| The flyout | What is sent | When |
| --- | --- | --- |
| No editor open, or an editor without changes | The list of processors | At once, on every change of the list |
| An editor whose form is valid | The list with the processor of the form in the place it would get | 300 ms after the last change |
| An editor with changes that are not a valid processor | Nothing. The last answer stays, with a note | |

The form gives its processor without showing its errors (`draft` of `useProcessorForm`), and "Apply" commits the same processor, so applying what was just simulated makes no new call.

**The output of one processor.** The eye button of a card selects it (`selectedKey` in the flyout machine). The rows and the first columns are then the records as they leave that processor (`output_at: { step }`), and a note above the table says so. The status of a row and the counts of every card stay over all processors of the node, which is what the service returns. Selecting the last processor sends no `output_at`, since that is the output of the node. The selection is not kept when its processor is deleted or when an editor opens, since the editor previews the output of the node, and each change of it is one call. The eye is not offered once the service answered that it cannot simulate.

**The diff of a record.** With an answer on screen, each row has an expand button that opens the record in place of the table (`preview/record_diff_panel.tsx`): the sampled record against its output, both as table rows written as JSON with their paths in order (`services/unit_preview/record_diff.ts`), in an inline Monaco diff, with how many fields were added, changed and removed. It follows the answer, so it changes while a processor is typed and shows the output of the selected processor. A record that was dropped, whose output was cut, or that was not simulated is shown as it was sampled, with the reason. It does not use `getDocViewerDiffStrings` of the Classic processing tab, which flattens the original side again: both sides are flat here, and an empty map would look added.

A `501` of `_simulate` stops simulating until the page is loaded again and leaves sampling alone. A `503` hides the pane, as it does for `_sample`.

## Managed `_bulk` sources and the docs signal

A Managed `_bulk` source (`async_bulk`) carries documents only. The UI saves it with `supported_telemetry: [docs]` and no `config`. Its endpoints are `<managed input url>/sources/elasticsearch/<source_id>/_bulk` and `.../<source_id>/<target>/_bulk`, where `<target>` is the fallback `_index`.

The ingress takes `create` actions only. Each document's `_index` must start with `logs-`, `metrics-` or `traces-`, otherwise that document gets a 403 inside an HTTP 200. A 201 means queued, not indexed.

Local Elasticsearch destinations take docs in every mode:

| Mode | Saved config for docs | Key scope for docs |
|---|---|---|
| Auto | `docs` in `supported_telemetry` | `logs-*`, `metrics-*`, `traces-*` |
| Auto, custom write patterns | one `write_patterns` entry scoped to `[docs]`, each pattern starting with `logs-`, `metrics-` or `traces-` | those patterns |
| Fixed | one `index` entry scoped to `[docs]`, any name | that index |

A Fixed docs index replaces the `_index` after the ingress checks it, so requests still need a prefixed `_index`.

Units saved before this change aren't migrated. An `async_bulk` source with OTel signals fails validate with E021, which blocks every unit PUT until the source is recreated. An Auto destination saved with `[logs, metrics, traces]` doesn't connect to a docs source until it is recreated.

There is no Logstash tab. The ingress has no `GET` routes, and the Logstash Elasticsearch output hangs on its startup health checks.

## End-to-end testing

The full UI-engineer runbook (kind, two Tilts, serverless ES, Kibana, then one CLI) is the [`@kbn/streams-dev-cli` README](../../../packages/private/kbn-streams-dev-cli/README.md). Short version once the four long-lived processes are up:

```sh
node x-pack/scripts/streams_dev status   # what is running, what is missing, how to fix it
node x-pack/scripts/streams_dev up       # set up the cluster, publish a unit, keep traffic flowing
```

Login is `elastic_serverless` / `changeme`.

[These instructions](https://github.com/elastic/ingest-dev/issues/9168#issuecomment-5427844503) can be used for testing source ingestion by running the `hosted-otel-collector` locally.

[These instructions](https://github.com/elastic/streams-config-distributor/tree/main/testing/kibana) can be used for running the `streams-config-distributor` locally. You can then place the following in your `kibana.dev.yml` using the values you get from the instructions:


```
xpack.streams.distributor.url: <DISTRIBUTOR_URL>
xpack.streams.distributor.ssl.certificate: <CERT_PATH>
xpack.streams.distributor.ssl.key: <KEY_PATH>
xpack.streams.distributor.ssl.certificateAuthorities: <CA_PATH>
```
