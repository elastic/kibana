# @kbn/core-saved-objects-migration-server

Changing a saved object type raises two questions: how do we read a document written by another version, and how do we bring the indices up to date?

- **One document:** plugins describe changes in [model versions](/src/core/packages/saved-objects/server/docs/model_versions.md). The [document migrator](src/document_migrator/document_migrator.ts) prepares transforms from the registered types. Both the startup migration and the [repository](/src/core/packages/saved-objects/api-server-internal/src/lib/apis/helpers/migration.ts) use them.
- **A deployment:** [SavedObjectsService](/src/core/packages/saved-objects/server-internal/README.md) waits for [KibanaMigrator](src/kibana_migrator.ts) to finish the startup run. `migrations.algorithm` selects the [v2 state machine](src/README.md) or the [zero-downtime algorithm](src/zdt/run_zdt_migration.ts). They share document transforms but have separate index coordination and retry logic. The [migrator mocks](mocks.ts) are for internal Core tests.

## Old indices after a successful upgrade

An old version in an index name doesn't mean the index is unused. Before 8.8, upgrades could leave copies like `.kibana_7.17.0_001` behind. A compatible upgrade now keeps the concrete index and moves the version alias.

After the first successful v2 run, an actively migrating node checks for [leftover indices](src/cleanup_outdated_indices.ts) in the background, once per process. This doesn't delay startup or run on waiting nodes, CI reruns or zero-downtime migrations. It's separate from deleting excluded **documents** during a migration.

By default, [`migrations.cleanupOutdatedIndices`](/src/core/packages/saved-objects/base-server/src/saved_objects_config.ts) is `'warn'` (report only). `false` skips the check; `true` deletes eligible leftovers.

For each index family, the unversioned and current version aliases must point to the same single live index. Cleanup never targets that index. It checks leftover names, versions and aliases, then requires both creation and last update to be at least `migrations.cleanupOutdatedIndicesMinAgeDays` old (default 30 days). A custom alias or an unknown last update keeps the index out of the deletion list.

Cleanup deletes at most 20 indices per request. If a request fails, Kibana logs the failure and continues with the next group. See the [candidate selection tests](src/cleanup_outdated_indices.test.ts) and the [integration test for all three modes](/src/core/packages/core/server/integration_tests/saved_objects/migrations/group5/cleanup_outdated_indices.test.ts).

## Entry points

- `@kbn/core-saved-objects-migration-server/internal`: Core implementation.
- `@kbn/core-saved-objects-migration-server/mocks`: Core test doubles, including `mockKibanaMigrator` and `migrationMocks`.
