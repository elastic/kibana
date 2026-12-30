---
name: entity-store
description: >
  Platform Entity Store architecture and implementation guide (Security Entity Analytics
  still owns HTTP routes/auth for now).
  Use when working with Entity Store code, entity analytics, entity resolution,
  golden entity, alias entity, resolved_to, resolution fields, entity maintainers,
  EUID, entity CRUD API, or related features.
  Also use when someone asks "how does entity store work", "entity store v2",
  "entity maintainer", or mentions the entity_store plugin under
  x-pack/platform/plugins/shared/entity_store/.
  NOTE: This is the persisted Entity Store index/engine — not Observability's field-based
  entity model or KI Features. Obs/KI consumers are a follow-up.
---

# Entity Store (platform shared)

Entity Store is a **platform shared** plugin (`group: platform`, `visibility: shared`) that
aggregates entity-centric data into a solution-neutral shared index. It lives in
`x-pack/platform/plugins/shared/entity_store/`. Security Solution Entity Analytics is still
the primary product consumer; HTTP routes remain under `/api/security/entity_store` and
require `securitySolution` privileges in this phase.

> Observability entity helpers / Nightshift KI Features are a separate model today.
> Wiring Obs/KI to this shared store is an explicit follow-up.

**Two versions exist:**
- **v2 (ESQL + Kibana Task)** — active architecture, default since 9.4.0. All new features (Entity Resolution, CRUD API, Maintainers) are v2-only.
- **v1 (Transforms + Enrich Policies)** — legacy, pre-9.4.0. See [references/v1-legacy.md](references/v1-legacy.md) only when debugging older deployments or support tickets.

## v2 Architecture (Active — 9.4.0+)

- **Kibana Task** per entity type (`entity_store:v2:extract_entity_task:{type}`, timeout 59s) runs ESQL extraction. Default cadence: user and host 1m, service 10m, generic 30m (`DEFAULT_CONFIG_BY_TYPE` in `server/domain/config/merge_config.ts`). A sampled timestamp probe splits the window into log slices; entity pages inside a slice use an entity-id cursor. See `server/domain/logs_extraction/PAGINATION.md`.
- **Dual-process extraction (user only, behind `entityStore.dualProcess.enabled`)**: a second task, `entity_store:v2:extract_entity_non_priority_task:user`, also runs every 1m. Priority (the original task) reads only `event.kind: asset` logs, defers on the volume cap and never samples. Non-priority reads everything else, drops on the cap and uses adaptive ES|QL `SAMPLE`. Each process has its own cursor, status and error on the engine descriptor (`nonPriorityLogExtractionState`, `nonPriorityStatus`, `nonPriorityError`).
- **Upsert with conflict retry** — never overwrites entire documents
- **LOOKUP JOIN + COALESCE** for field retention — preserves API-set fields across extraction runs
- **EUID** — deterministic entity ID via `euid.getEuidFromObject(getBuiltInEntityDefinition('host'), doc)` from `@kbn/entity-store/common/euid_helpers` (there is no `@kbn/entity-store-plugin`). Browser code must not import that synchronously — it pulls in `@kbn/streamlang`; use `loadEuidApi()` / `euid_browser` instead. Also ES stored scripts.
- **Single shared index** — `.entities.v2.latest.{namespace}`, all entity types, scoped by `entity.EngineMetadata.Type`
- **Legacy rename (feature-flagged)** — pre-platform installs used `.entities.v2.*.security_{namespace}`. Migration to solution-neutral names is gated by `entityStore.migrateLegacySecurityAssets`. LaunchDarkly supplies the value where it is reachable. Self-managed and other unreachable deployments fall back to **on**. While the old concrete index still exists, reads and writes stay on it. When the flag is enabled, install and the upgrade task `entity_store:v2:legacy_security_assets_migration` reindex latest/metadata/history (and drop the short-retention updates buffer), retarget aliases, then delete the old assets. Compatibility aliases (`.entities.v2.latest.security_{ns}`, `.entities.v2.metadata.security_{ns}`) are added after delete so roles granting `security_*` keep matching. Override locally with `feature_flags.overrides.entityStore.migrateLegacySecurityAssets`. Coordinate elasticsearch-controller / ES reserved role updates with this Kibana release. Custom roles that only grant `security_*` patterns still pass enable/install privilege checks (OR with neutral names), but queries against neutral names can 403 until roles are updated.
- **Auto-enabled** — installs on Security Solution navigation. `entityStore` is a required plugin dependency of `securitySolution`.

## Entity Types

**Host** (`host.name`), **User** (`user.name`), **Service**, **Generic** (dynamic, Asset Inventory).

User entities use namespace-qualified `entity.id` (`user:id@namespace`). `entity.namespace` from `event.module`. Non-IDP entities have `namespace: 'local'`, confidence `medium`. IDP user entities are only created from `event.kind: asset` events; other events can enrich one that already exists but never create it.

## Plugin Location

```
x-pack/platform/plugins/shared/entity_store/
├── common/domain/definitions/        # Entity schemas, field definitions
├── server/
│   ├── plugin.ts                     # Setup + start contracts
│   ├── domain/
│   │   ├── asset_manager/            # Engine lifecycle + legacy index migration
│   │   ├── resolution/               # Resolution: link/unlink/group
│   │   ├── crud_client/              # CRUD: create/update/bulk/delete
│   │   ├── config/merge_config.ts    # Log extraction config layers (getMergedConfig)
│   │   ├── errors/                   # 14 error classes (see references/errors.md)
│   │   └── logs_extraction/          # ESQL query builders, sampling.ts, PAGINATION.md
│   ├── routes/apis/                  # Route handlers (still /api/security/...)
│   └── tasks/
│       ├── extract_entity_task.ts    # ESQL extraction; one task per type, plus non-priority for user
│       └── entity_maintainers/       # Maintainers framework (plural)
```

## References

**IMPORTANT: Never guess route paths, field names, error classes, or API shapes from memory. READ the relevant reference file first — your training data is stale.**

| When you need to... | READ this file first |
|---------------------|---------------------|
| Call any Entity Store API or write curl | [references/api-routes.md](references/api-routes.md) |
| Work with resolution (link/unlink/group) | [references/resolution.md](references/resolution.md) |
| Register or debug a maintainer | [references/maintainers.md](references/maintainers.md) |
| Work with the risk score maintainer, its feature gates, or create-if-missing | [references/risk-score.md](references/risk-score.md) |
| Construct or parse an entity.id (EUID) | [references/euid.md](references/euid.md) |
| Handle errors or write error handling code | [references/errors.md](references/errors.md) |
| Use plugin contracts or handler context | [references/contracts.md](references/contracts.md) |
| Debug pre-9.4 / v1 deployments or support tickets | [references/v1-legacy.md](references/v1-legacy.md) |

## Key Facts (inline — don't rely on memory for these)

**Public route base:** `/api/security/entity_store/` — API version `2023-10-31` (use header `elastic-api-version: 2023-10-31`)
**Internal route base:** `/internal/security/entity_store/` — API version `2` (use header `elastic-api-version: 2`)
**Public routes:** status, install, update, uninstall, start, stop, history_snapshot (enable/disable), CRUD (entities), resolution (link/unlink/group, rules)
**Internal routes:** check_privileges, start, stop (per process), `{entityType}` (per-type config), entity_maintainers, force_log_extraction, force_history_snapshot
**Resolution routes (public):** `resolution/link` (POST), `resolution/unlink` (POST), `resolution/group` (GET)
**Maintainer routes (internal):** `entity_maintainers` (GET), `entity_maintainers/start/{id}` (PUT), `entity_maintainers/stop/{id}` (PUT), `entity_maintainers/run/{id}` (POST), `entity_maintainers/init` (POST)
**Resolution field path:** `entity.relationships.resolution.resolved_to` (NOT `entity.resolved_to`)
**Target entity** = no `resolved_to` field. **Alias entity** = has `resolved_to` pointing to target's `entity.id`.
**Create** uses `esClient.create()`. **Bulk** writes to LATEST index (not UPDATES).
**UnlinkResult:** `{ unlinked: string[], skipped: string[] }` — non-aliases silently skipped, no error thrown.
**Start contract CRUD client** exposes create + update only (not full CRUD).

## Gotchas

- **Route paths use underscores** — `entity_maintainers` not `entity-maintainers`. All routes follow this pattern.
- **Unlink skips non-aliases silently** — `UnlinkResult` has a `skipped: string[]` field for entities without `resolved_to`. No error thrown.
- **`?force=true` required** for CRUD updates to fields without `allowAPIUpdate: true`. Resolution fields have it set, so no force needed for resolution operations.
- **`entity.source` is an array**. Previously was a single string. UI must handle arrays.
- **`entity.source` ≠ `entity.namespace`** — `entity.source` (array) lists the index names the entity data came from. `entity.namespace` is the identity provider namespace (`active_directory`, `okta`, `entra_id`, `local`). For resolution target selection by IDP priority, use `entity.namespace`.
- **Document `_id` = SHA-256 hash of EUID** — not the EUID itself. See `hashEuid` in `common/domain/euid/hash_euid.ts` (`HASH_ALG = 'sha256'`).
- **v1 endpoints being removed** — v1 routes are deprecated and being removed. For v1 details, see [references/v1-legacy.md](references/v1-legacy.md).
- **CCS indices are part of the main extraction query**. `getLocalAndRemoteIndexPatterns` splits local and `cluster:` patterns, and both go into one ES|QL query. ES|QL views (`$.*`) are excluded on origin and on every remote.
- **bucket_sort VALUE_NULL** — grouping queries using `bucket_sort` with pagination error if `from` is null. Always coalesce to 0: `from: pageIndex * pageSize || 0`. Manifests as `EsError: [bucket_sort] from doesn't support values of type: VALUE_NULL`.
- **Never re-export a *value* from `common/index.ts`** — `kibana.jsonc` lists that barrel under `extraPublicDirs`, so the optimizer makes it a bundle entry whose exports are consumed by other plugins at runtime (via `__kbnBundles__`), which means every export must be kept. Nothing there can be tree-shaken, so a value re-export ships its entire source module — plus that module's runtime imports — on every page load, even when the only consumer is server code. Re-exporting `ENTITY_CREATED_BY` from `domain/definitions/common_fields` cost +4.9KB (+46% over the `entityStore` page-load limit) and failed CI. Server-only values belong in a deep import at the call site (e.g. `@kbn/entity-store/common/domain/definitions/common_fields`); `export type` is free. Verify with `node scripts/build_kibana_platform_plugins.js --dist`, then read the `page load bundle size` entry for `entityStore` in `target/public/bundles/metrics.json`.
- **ES bulk `update` with partial `doc` does NOT run `default_pipeline`** — known upstream bug ([elastic/elasticsearch#105804](https://github.com/elastic/elasticsearch/issues/105804), fix targeted for ES v9.4.0). The latest index has a `dot_expander` pipeline, but it's bypassed by partial updates. Always use `unflattenObject` from `@kbn/object-utils` when writing partial docs with dotted keys (see `bulkUpdateEntityDocs` in `infra/elasticsearch/resolution.ts`).

## Licensing

- **Entity Store** (v2) — all license tiers
- **Entity Graph** — Platinum+
- **Entity Analytics** — Platinum+
- **Advanced Entity Analytics** (includes Entity Resolution) — Enterprise (ESS) + Complete (Serverless)

## Feature Gating

**Three separate gates exist — don't confuse them:**

1. **UI setting** `securitySolution:entityStoreEnableV2` — runtime toggle for v2 features in the frontend (entity store data source, id-based scoring, dual-write)
   - Frontend: `useUiSetting$<boolean>('securitySolution:entityStoreEnableV2')`
   - Constant: `FF_ENABLE_ENTITY_STORE_V2` from `@kbn/entity-store/public`

2. **Experimental feature flag** `entityAnalyticsEntityStoreV2` — gates server-side plugin setup (risk score maintainer registration). Requires Kibana restart.
   - Enable in `kibana.dev.yml`: `xpack.securitySolution.enableExperimental: ['entityAnalyticsEntityStoreV2']`
   - Defaults to `true` in `common/experimental_features.ts`
   - The **risk score maintainer** only registers when this flag is `true` (checked in `plugin.ts` at setup)

3. **Cloud feature flag** `entityStore.dualProcess.enabled` (`FF_DUAL_PROCESS_ENABLED` from `common/index.ts`, default `false`) turns on priority and non-priority extraction for user. Read at runtime, no restart needed.
   - Both task types are registered and scheduled no matter the flag. With the flag off the non-priority task does nothing on each run, and flag transitions set `nonPriorityStatus` (turning it off also clears the non-priority cursor and error).
   - With the flag off: internal `start`/`stop` return 404, `force_log_extraction` defaults to `single`, and `GET /status` leaves out the `nonPriority` block.
   - Enable locally with `feature_flags.overrides.entityStore.dualProcess.enabled: true`.

A fourth, narrower gate — the `riskScoreCreateMissingEntitiesEnabled` experimental feature flag (defaults to `true`) — controls only the risk score maintainer's create-if-missing path and remains available as a kill switch. See [references/risk-score.md](references/risk-score.md).

## Risk Score Architecture (v2)

The risk score maintainer (`id: 'risk-score'`) is registered by `security_solution` plugin (not `entity_store`) via `registerRiskScoreMaintainer()`. It **dual-writes** to both the risk score index AND the entity store in the same run.

**When to use which source:**
- **Entity Store** (`entity.risk.*`, `entity.relationships.resolution.risk.*`) — for displaying score badges, score values, risk levels. Primary source for scores.
- **Risk score index** (`risk-score.risk-score-default`) — for detailed breakdowns (category scores, inputs, modifiers, Lens visualizations). Query with `useRiskScore()` hook + `score_type` filter.

Optionally, the maintainer can create entities missing from the store instead of dropping their scores, gated by a conservative per-type creation policy and stamped with `entity.created_by`. See [references/risk-score.md](references/risk-score.md) for gates, the creation policy, and funnel semantics.
