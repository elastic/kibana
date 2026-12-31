# @kbn/core-test-helpers-so-type-serializer

The [Saved Objects snapshot CLI](/packages/kbn-check-saved-objects-cli/src/snapshots/take_snapshot.ts) uses [`extractMigrationInfo`](src/extract_migration_info.ts) and [`getMigrationHash`](src/get_migration_hash.ts) to compare registered type definitions across builds. It snapshots mappings, schemas and migration versions, not migrated documents. The [encrypted saved objects registration test](/x-pack/platform/plugins/shared/encrypted_saved_objects/integration_tests/ci_checks/check_registered_types.test.ts) uses the same extractor to check model versions.

Moon selects affected projects by dependency, not by which entry point a caller imports. Keeping the serializer in its own dev-only project means a serializer change selects the CLI and encrypted saved objects plugin without also selecting `@kbn/core` just because its route tests use [server fixtures](../test-utils).

When [flattening mappings](src/flatten_mappings.ts), preserve empty mappings such as `properties: {}`. Dropping them changes what the CLI can reconstruct from the snapshot.

Run the serializer tests from the repository root with `node scripts/jest --config=src/core/packages/test-helpers/so-type-serializer/jest.config.js`.
