# Saved Objects v2 migrations

## Introduction

V2 upgrades each saved object index in restartable steps. If an instance stops, its replacement starts at `INIT` and inspects Elasticsearch again. Each action must be safe to repeat, even if another instance completed it first. The design target was less than ten minutes of downtime for 100,000 objects without losing acknowledged writes. That's not a timeout. See the [migration RFC](/legacy_rfcs/text/0013_saved_object_migrations.md) for the motivation.

This guide follows `.kibana`. The [v2 runner](run_v2_migration.ts) checks the previous version using the main index aliases, then starts a machine per index, including `.kibana_task_manager`. The [service](/src/core/packages/saved-objects/server-internal/src/saved_objects_service.ts) currently requires at least 8.18.0 for an upgrade from an existing deployment. On memory-constrained nodes the runner caps the batch size and processes indices sequentially instead of in parallel.

## Algorithm steps

To trace a log line, find its control state in [next.ts](next.ts) for the action and in [model.ts](model/model.ts) for the transition. The [state-action machine](state_action_machine.ts) repeatedly evaluates `model(state, await next(state)())` until `next` returns no action. See [Computation and State Machines](https://www.microsoft.com/en-us/research/uploads/prod/2016/12/Computation-and-State-Machines.pdf) for the underlying model.

[Retryable Elasticsearch errors](model/retry_state.ts) repeat the step with increasing delays, capped at 64 seconds. Once `migrations.retryAttempts` is exhausted the machine stops at `FATAL`. The diagram shows the main paths, omitting most retries and error exits.

### State diagram

```mermaid
flowchart TD
  INIT -->|waiting node| WAIT_FOR_MIGRATION_COMPLETION
  WAIT_FOR_MIGRATION_COMPLETION -->|aliases agree| DONE
  INIT -->|no current alias| CREATE_INDEX_CHECK_CLUSTER_ROUTING_ALLOCATION
  CREATE_INDEX_CHECK_CLUSTER_ROUTING_ALLOCATION --> CREATE_NEW_TARGET
  CREATE_NEW_TARGET -->|created| CHECK_VERSION_INDEX_READY_ACTIONS
  CREATE_NEW_TARGET -->|already exists| OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT
  INIT -->|current alias exists| WAIT_FOR_YELLOW_SOURCE
  WAIT_FOR_YELLOW_SOURCE --> UPDATE_SOURCE_MAPPINGS_PROPERTIES
  UPDATE_SOURCE_MAPPINGS_PROPERTIES -->|incompatible| FATAL
  UPDATE_SOURCE_MAPPINGS_PROPERTIES -->|version already current| OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT
  UPDATE_SOURCE_MAPPINGS_PROPERTIES -->|compatible upgrade| COMPATIBLE_UPDATE_CHECK_CLUSTER_ROUTING_ALLOCATION
  COMPATIBLE_UPDATE_CHECK_CLUSTER_ROUTING_ALLOCATION --> CLEANUP_UNKNOWN_AND_EXCLUDED
  CLEANUP_UNKNOWN_AND_EXCLUDED -->|unknown objects retained| FATAL
  CLEANUP_UNKNOWN_AND_EXCLUDED -->|nothing to delete| PREPARE_COMPATIBLE_MIGRATION
  CLEANUP_UNKNOWN_AND_EXCLUDED --> CLEANUP_UNKNOWN_AND_EXCLUDED_WAIT_FOR_TASK
  CLEANUP_UNKNOWN_AND_EXCLUDED_WAIT_FOR_TASK -->|retry cleanup| CLEANUP_UNKNOWN_AND_EXCLUDED
  CLEANUP_UNKNOWN_AND_EXCLUDED_WAIT_FOR_TASK --> PREPARE_COMPATIBLE_MIGRATION
  PREPARE_COMPATIBLE_MIGRATION -->|deletions| REFRESH_SOURCE
  PREPARE_COMPATIBLE_MIGRATION -->|no deletions| OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT
  REFRESH_SOURCE --> OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT
  OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT --> OUTDATED_DOCUMENTS_SEARCH_READ
  OUTDATED_DOCUMENTS_SEARCH_READ -->|batch| OUTDATED_DOCUMENTS_TRANSFORM
  OUTDATED_DOCUMENTS_TRANSFORM -->|collect errors| OUTDATED_DOCUMENTS_SEARCH_READ
  OUTDATED_DOCUMENTS_SEARCH_READ -->|unresolved errors at end| FATAL
  OUTDATED_DOCUMENTS_TRANSFORM --> TRANSFORMED_DOCUMENTS_BULK_INDEX
  TRANSFORMED_DOCUMENTS_BULK_INDEX -->|more batches| TRANSFORMED_DOCUMENTS_BULK_INDEX
  TRANSFORMED_DOCUMENTS_BULK_INDEX --> OUTDATED_DOCUMENTS_SEARCH_READ
  OUTDATED_DOCUMENTS_SEARCH_READ -->|finished| OUTDATED_DOCUMENTS_SEARCH_CLOSE_PIT
  OUTDATED_DOCUMENTS_SEARCH_CLOSE_PIT -->|writes| OUTDATED_DOCUMENTS_REFRESH
  OUTDATED_DOCUMENTS_SEARCH_CLOSE_PIT -->|no writes| CHECK_TARGET_MAPPINGS
  OUTDATED_DOCUMENTS_REFRESH --> CHECK_TARGET_MAPPINGS
  CHECK_TARGET_MAPPINGS -->|changed| UPDATE_TARGET_MAPPINGS_PROPERTIES
  UPDATE_TARGET_MAPPINGS_PROPERTIES --> UPDATE_TARGET_MAPPINGS_PROPERTIES_WAIT_FOR_TASK
  UPDATE_TARGET_MAPPINGS_PROPERTIES_WAIT_FOR_TASK --> UPDATE_TARGET_MAPPINGS_META
  CHECK_TARGET_MAPPINGS -->|only new types| UPDATE_TARGET_MAPPINGS_META
  UPDATE_TARGET_MAPPINGS_META --> CHECK_VERSION_INDEX_READY_ACTIONS
  CHECK_TARGET_MAPPINGS -->|match| CHECK_VERSION_INDEX_READY_ACTIONS
  CHECK_VERSION_INDEX_READY_ACTIONS -->|no actions| DONE
  CHECK_VERSION_INDEX_READY_ACTIONS -->|pending aliases| MARK_VERSION_INDEX_READY
  MARK_VERSION_INDEX_READY --> DONE
  MARK_VERSION_INDEX_READY -->|alias conflict| MARK_VERSION_INDEX_READY_CONFLICT
  MARK_VERSION_INDEX_READY_CONFLICT -->|same version| DONE
  MARK_VERSION_INDEX_READY_CONFLICT -->|different version| FATAL
```

### INIT

`fetchIndices` reads mappings and aliases. An alias pointing to multiple indices, a current alias pointing to a newer version's index, or a newer version alias makes migration unsafe. Otherwise, the current alias identifies the source. No current alias means a fresh deployment, even if an earlier attempt created a target without publishing its aliases.

### WAIT_FOR_MIGRATION_COMPLETION

Background-tasks-only nodes poll `fetchIndices` every two seconds instead of migrating. They finish when the current alias (`.kibana`) and version alias (`.kibana_<version>`) both point to the same index.

### CREATE_INDEX_CHECK_CLUSTER_ROUTING_ALLOCATION

`checkClusterRoutingAllocationEnabled` requires `cluster.routing.allocation.enable` to be unset or `all`. With `primaries`, `new_primaries` or `none`, the machine retries with `incompatible_cluster_routing_allocation`. The target needs replica allocation to reach green.

### CREATE_NEW_TARGET

`createIndex` waits for green. A newly created index can go straight to publishing aliases. An existing target might contain documents from an interrupted attempt, so scan it first. Green timeouts retry; exceeding the cluster shard limit is fatal.

### WAIT_FOR_YELLOW_SOURCE

`waitForIndexStatus` waits for the existing index's primary shards. Unlike a fresh target, the source only needs to reach yellow. A timeout retries this step.

### UPDATE_SOURCE_MAPPINGS_PROPERTIES

[updateSourceMappingsProperties](actions/update_source_mappings_properties.ts) applies changed properties without updating `_meta` yet. Incompatible mappings are fatal, whether detected during an upgrade or on an already migrated deployment. There's no fallback to reindexing.

If the aliases already agree, skip upgrade cleanup but still scan for outdated documents: a newly enabled plugin may have registered types that were absent on the previous run. Otherwise, upgrade the existing index in place.

### COMPATIBLE_UPDATE_CHECK_CLUSTER_ROUTING_ALLOCATION

Repeat the [allocation check](#create_index_check_cluster_routing_allocation) before launching asynchronous delete-by-query tasks. A readable source doesn't imply the cluster can allocate shards for those tasks.

### CLEANUP_UNKNOWN_AND_EXCLUDED

[cleanupUnknownAndExcluded](actions/cleanup_unknown_and_excluded.ts) distinguishes objects matching a type's `excludeOnUpgrade` filter, removed types and unknown types. Disabling a plugin can make its objects unknown. Unknown objects halt the upgrade unless `migrations.discardUnknownObjects` matches the target Kibana version. Restore the missing registration if the data should survive. Discarding deletes data.

If there are no deletion filters, proceed directly to alias preparation. Otherwise track the delete-by-query task. See [resolving unknown saved object types](https://www.elastic.co/guide/en/kibana/current/resolve-migrations-failures.html#unknown-saved-object-types).

### CLEANUP_UNKNOWN_AND_EXCLUDED_WAIT_FOR_TASK

`waitForDeleteByQueryTask` polls the same task on timeout. Failures or version conflicts can mean another instance acted first. Retry cleanup, not just the wait, up to the retry limit.

### PREPARE_COMPATIBLE_MIGRATION

`updateAliases` removes the previous version alias and sets the current version alias **before** transforming documents. This stops writes through the old alias. A concurrent instance may already have removed it (`alias_not_found_exception`); either way, refresh if cleanup requires it, otherwise start the scan.

### REFRESH_SOURCE

`refreshIndex` makes deletions visible before the next search opens a point in time (PIT).

### OUTDATED_DOCUMENTS_SEARCH_OPEN_PIT

`openPit` uses the [point in time API](https://www.elastic.co/guide/en/elasticsearch/reference/current/point-in-time-api.html) to give the scan a consistent view of the target while multiple instances may be writing.

### OUTDATED_DOCUMENTS_SEARCH_READ

`readWithPit` pages through the [outdated documents query](get_outdated_documents_query.ts) using `search_after`. If a response exceeds `migrations.maxReadBatchSizeBytes`, halve the batch size and retry. A single document too large to read is fatal.

### OUTDATED_DOCUMENTS_TRANSFORM

`transformDocs` runs [document transforms](core/migrate_raw_docs.ts). By default, the first corruption or transform error stops writes, but the scan continues to identify other failures before terminating. When `migrations.discardCorruptObjects` matches the target version, the [write batches](model/create_batches.ts) instead include deletions for failed documents alongside updates to valid ones. A single transformed document larger than `migrations.maxBatchSizeBytes` stops the migration.

### TRANSFORMED_DOCUMENTS_BULK_INDEX

For in-place updates, the [bulk operation builder](model/helpers.ts) includes the original sequence number and primary term when available to prevent a stale read from overwriting a newer write. [bulkOverwriteTransformedDocuments](actions/bulk_overwrite_transformed_documents.ts) ignores version conflicts because another instance already updated the document. Retry unavailable shards; a rejected oversized request is fatal. Finish all write batches before reading again.

### OUTDATED_DOCUMENTS_SEARCH_CLOSE_PIT

At the end of a successful scan, `closePit` releases the search context. If no documents changed, skip the refresh.

### OUTDATED_DOCUMENTS_REFRESH

`refreshIndex` makes transformed documents searchable before checking mappings.

### CHECK_TARGET_MAPPINGS

[checkTargetTypesMappings](actions/check_target_mappings.ts) compares registered types with mapping versions or legacy hashes in `_meta`. Missing metadata or a changed `dynamic` setting requires picking up mappings for all documents. Changes to existing types require only those types. New types alone need only a metadata update; matching mappings need neither.

### UPDATE_TARGET_MAPPINGS_PROPERTIES

`updateAndPickupMappings` updates properties and runs update-by-query so existing documents become searchable under the new mappings.

### UPDATE_TARGET_MAPPINGS_PROPERTIES_WAIT_FOR_TASK

`waitForPickupUpdatedMappingsTask` polls the same task after a timeout. A retryable task failure goes back to the properties update.

### UPDATE_TARGET_MAPPINGS_META

`updateMappings` records the mapping metadata after the properties and affected documents are up to date. Elasticsearch replaces `_meta` rather than merging it, so [mergeMappingMeta](model/helpers.ts) preserves stored versions for types whose plugins are disabled on this instance.

### CHECK_VERSION_INDEX_READY_ACTIONS

This is a local decision (`noop`). Only a fresh target still has pending alias actions. An in-place upgrade or restart can finish here.

### MARK_VERSION_INDEX_READY

`updateAliases` publishes the current and version aliases atomically. On `alias_not_found_exception`, check whether a competing instance finished first.

### MARK_VERSION_INDEX_READY_CONFLICT

`fetchIndices` must find both aliases pointing to the same single index. Otherwise, stop: serving two versions concurrently risks losing writes.

### FATAL

Read the reason for this index, correct the condition and restart Kibana. Restarting repeats the checks; it doesn't require deleting the index.

### DONE

This **index** is ready. Only when the whole run succeeds can [background cleanup of old indices](../README.md#old-indices-after-a-successful-upgrade) begin. That cleanup is not a state in this machine.

## Manual QA test plan

Use a disposable deployment and a document with a known transform. The original pre-7.11 dashboard fixture checked `migrationVersion` at 7.11.0. For current upgrades, use a supported source version and check both the transformed attributes and the type's migration version.

1. Disable the owning plugin before upgrade. If its objects become unknown, verify that the upgrade stops without discarding them. Re-enable the plugin and restart; check the document was migrated.
2. Upgrade with the plugin enabled, then disable it and restart at the same version. Verify the restart avoids upgrade cleanup and the document remains available after re-enabling the plugin.
3. Repeat the first scenario with multiple instances. Check that they agree on the aliases and don't apply the transform twice.
4. Mixed plugin configurations are unsupported. As a regression test only, enable the plugin on half the instances and verify that concurrent attempts don't lose the document.
