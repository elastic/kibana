# Item 3 Progress: Migrator Manifest Extractor, CLI, and Serverless Build Task

## Status
PASS

## Files Changed

### New Files
- `src/core/test-helpers/kbn-server/src/migrator_manifest.ts`: Pure manifest schema types, constants (`MIGRATOR_MANIFEST_SCHEMA_VERSION`, `CONDITIONAL_REGISTRATION_PREDICATES`, `APPLIED_ENABLEMENT_ALIASES`, `CUSTOM_ENABLEMENT_DEPRECATIONS`), `buildMigratorManifest`, and deterministic minified `serializeMigratorManifest`.
- `src/core/test-helpers/kbn-server/src/generate_migrator_manifest.ts`: Serverless production `Root` boot orchestrator (`generateMigratorManifest`), CLI argument parser (`parseGenerateMigratorManifestCliArgs`), and CLI runner (`runGenerateMigratorManifestCli`).
- `src/core/test-helpers/kbn-server/src/migrator_manifest.test.ts`: Unit tests covering determinism, schema completeness, ownership/group validation, enablement aliases/deprecations, `latestModelVersion`, and CLI argument parsing.
- `scripts/generate_migrator_manifest.js`: Standalone ES5-compatible CLI entrypoint invoking `runGenerateMigratorManifestCli()`.
- `src/dev/build/tasks/generate_migrator_manifest_task.ts`: Serverless-only `GenerateMigratorManifest` build task that invokes the generator once on host Node and copies `<platform>/config_defaults/migrator-manifest.json` into all targeted serverless platforms.
- `src/dev/build/tasks/generate_migrator_manifest_task.test.ts`: Unit tests covering non-serverless skip, generate-once-and-copy for `linux-x64-serverless` and `linux-arm64-serverless`, absence of `data/uuid`, and error propagation.

### Modified Files
- `src/core/test-helpers/kbn-server/src/index.ts` and `src/core/test-helpers/kbn-server/index.ts`: Exported manifest builder, generator, CLI helpers, constants, and types.
- `src/core/test-helpers/kbn-server/tsconfig.json` and `src/core/test-helpers/kbn-server/moon.yml`: Added required `kbn_references` (`@kbn/core-plugins-server-internal`, `@kbn/core-saved-objects-base-server-internal`, `@kbn/core-saved-objects-server`, `@kbn/core-saved-objects-utils-server`, `@kbn/std`) and regenerated `moon.yml`.
- `src/dev/build/tasks/index.ts` and `src/dev/build/build_distributables.ts`: Exported and wired `Tasks.GenerateMigratorManifest` in `createPlatformFolders` right after `Tasks.CreateDistributionDefaults` and before `Tasks.AssertFileTime` / `Tasks.AssertPathLength` / `Tasks.AssertNoUUID`.
- `src/core/packages/saved-objects/server-internal/src/saved_objects_service.ts` and `saved_objects_service.test.ts`: Tagged core-internal `savedObjects.registerType` registrations with `'core'` so all 8 core Saved Object types have explicit ownership.
- `src/core/packages/usage-data/server-internal/src/core_usage_data_service.ts` and `core_usage_data_service.test.ts`: Passed `'core'` owner when registering `core-usage-stats`.
- `src/core/packages/root/server-internal/src/server.ts` and `server.test.ts`: Stopped `this.coreUsageData` during `Server.stop()` to clear `CoreUsageStatsClient`'s interval timer.
- `src/core/packages/elasticsearch/server-internal/src/get_cluster_info.ts`, `get_cluster_info.test.ts`, and `elasticsearch_service.ts`: Added `{ stop$, signal }` cancellation to `getClusterInfo$` before `shareReplay(1)` and completed `stop$` in `ElasticsearchService.stop()` so cluster-info retry timers and in-flight requests terminate cleanly on shutdown.
- `src/core/packages/feature-flags/server-internal/src/set_provider_with_retries.ts`, `set_provider_with_retries.test.ts`, and `feature_flags_service.ts`: Replaced unabortable `pRetry` loop with an `AbortSignal`-aware exponential backoff loop and aborted it in `FeatureFlagsService.stop()`.

## Decisions Not Dictated by Spec
1. Fixed three root-cause Core shutdown handle leaks instead of calling `process.exit(0)` in `scripts/generate_migrator_manifest.js`, so the CLI exits cleanly on its own after `await root.shutdown()`.
2. Tagged `SavedObjectsService.setup()`'s core `registerType` and `CoreUsageDataService`'s `core-usage-stats` registration with `'core'` so all 8 core SO types (`config`, `config-global`, `core-usage-stats`, `dynamic-config-overrides`, `feature-flags-overrides`, `legacy-url-alias`, `user-storage`, `user-storage-global`) pass strict ownership validation.
3. Used ES5 syntax (`var`, `function`) in `scripts/generate_migrator_manifest.js` to satisfy `@kbn/compat` lint rules enforced on top-level `scripts/*.js` entrypoints.
4. Deep-sorted plain object keys inside `baseRootMappings` and used ASCII code-unit ordering for all manifest keys and arrays to guarantee byte-identical minified JSON across runs.

## Verification Results

### 1. Real Smoke Test (No Elasticsearch, Port `5601` Held Bound)
Command:
- Two consecutive runs of `node scripts/generate_migrator_manifest.js --output /tmp/test-migrator-manifest.json` and `/tmp/test-migrator-manifest-2.json` while holding `127.0.0.1:5601` bound in a background Node TCP server, followed by full manifest assertions and cleanup of `/tmp/test-migrator-manifest*.json`.
- Additional post-ES5-update run of `node scripts/generate_migrator_manifest.js --output /tmp/test-migrator-manifest.json` with spot-check printout and cleanup.

Observed output:
- Run 1 exited cleanly on its own: `{ code: 0, signal: null, elapsedMs: 13318 }`.
- Run 2 exited cleanly on its own: `{ code: 0, signal: null, elapsedMs: 14289 }`.
- Re-run output was byte-identical (`raw1 === raw2`), minified (no newlines), valid JSON.
- Manifest stats:
  - Size: `76,835` bytes (~75.0 KB minified; `plugins` is 58,324 bytes for all 267 discovered plugins with full `requiredPlugins`, `indices` is 15,289 bytes for 191 SO types across 7 prefixes).
  - `schemaVersion`: `1`
  - `kibanaVersion`: `"9.7.0"`
  - `commitSha`: `"921c322889b044bb9ab02350db9e1011fdcfd739"`
  - Discovered plugins: `267` (all 267 have non-empty `group`)
  - Index prefixes: `7` (`.kibana`: 90, `.kibana_alerting_cases`: 30, `.kibana_analytics`: 19, `.kibana_ingest`: 19, `.kibana_security_solution`: 28, `.kibana_task_manager`: 4, `.kibana_usage_counters`: 1)
  - Active SO types: `191` (`8` owned by `'core'`, `183` owned by `64` plugins; 100% have valid `pluginId` and owning `group` or `'core'`)
  - `removedTypes`: `34` entries; `wipTypes`: `0` entries; `baseRootMappings`: populated (`properties` present, 589 bytes)
- Spot checks:
  - `spaces`: `{ group: 'platform', configPath: 'xpack.spaces', defaultEnabled: true, allowedEnabledValues: [true], requiredPlugins: ['features', 'licensing'] }`
  - `synthetics`: `{ group: 'observability', configPath: 'xpack.synthetics', defaultEnabled: true, allowedEnabledValues: [true, false], requiredPlugins: [27 sorted plugins] }`
  - `conditionalPredicates`: all 5 exact predicates present
  - `appliedEnablementAliases`: `[{ fromNamespace: 'xpack.uptime', toNamespace: 'xpack.synthetics' }]`
  - `deprecatedEnablementAliases` (`11` entries): includes `xpack.cloud.full_story.enabled`, `telemetry.enabled`, `enterpriseSearch.enabled`, `xpack.alerting.maintenanceWindow.enabled`, `xpack.case.enabled`, `xpack.integration_assistant.enabled`, `xpack.observabilityLogExplorer.enabled`, `xpack.siem.enabled`, `xpack.monitoring`, `xpack.cloud_integrations.chat.enabled`, and `xpack.digital_experience.enabled`; excludes `xpack.uptime`, `xpack.security.experimental.fipsMode.enabled`, and `xpack.monitoring.ccs.enabled`.
- `build/kibana/data/uuid`: confirmed absent (`false`).
- `git status`: no untracked manifest files in repo.

### 2. Scoped Type Checks (all exited 0)
- `node scripts/type_check --project src/core/test-helpers/kbn-server/tsconfig.json` (7.1s)
- `node scripts/type_check --project src/dev/tsconfig.json` (9.1s)
- `node scripts/type_check --project src/core/packages/saved-objects/server-internal/tsconfig.json` (0.9s)
- `node scripts/type_check --project src/core/packages/usage-data/server-internal/tsconfig.json` (1.0s)
- `node scripts/type_check --project src/core/packages/root/server-internal/tsconfig.json` (1.2s)
- `node scripts/type_check --project src/core/packages/elasticsearch/server-internal/tsconfig.json` (0.9s)
- `node scripts/type_check --project src/core/packages/feature-flags/server-internal/tsconfig.json` (0.9s)

### 3. Jest Unit Tests (all passed 100%)
- `node scripts/jest src/core/test-helpers/kbn-server`: 2 suites, 18 passed
- `node scripts/jest src/dev/build/tasks/generate_migrator_manifest_task.test.ts`: 1 suite, 3 passed
- `node scripts/jest src/core/packages/saved-objects/server-internal/src/saved_objects_service.test.ts`: 1 suite, 64 passed
- `node scripts/jest src/core/packages/usage-data/server-internal/src/core_usage_data_service.test.ts`: 1 suite, 33 passed
- `node scripts/jest src/core/packages/root/server-internal/src/server.test.ts`: 1 suite, 30 passed
- `node scripts/jest src/core/packages/elasticsearch/server-internal/src/get_cluster_info.test.ts`: 1 suite, 4 passed
- `node scripts/jest src/core/packages/elasticsearch/server-internal/src/elasticsearch_service.test.ts`: 1 suite, 38 passed
- `node scripts/jest src/core/packages/feature-flags/server-internal/src/set_provider_with_retries.test.ts`: 1 suite, 3 passed
- `node scripts/jest src/core/packages/feature-flags/server-internal/src/feature_flags_service.test.ts`: 1 suite, 62 passed

### 4. ESLint
- `node scripts/eslint` across all 22 new and modified files: 22 files linted successfully, 0 errors, 0 warnings.

## Issues and Notes
- **Manifest size (76,835 bytes vs ~20-45 KB spec estimate)**: Storing all 267 discovered Serverless plugins with their full `requiredPlugins` arrays accounts for 58,324 bytes (`indices` is 15,289 bytes for 191 SO types). All fields match the spec schema verbatim; nothing unexpected or bloated is included.
- **`xpack.digital_experience.enabled` casing**: The real deprecated config key registered by `digital_experience` (`configPath: 'xpack.digital_experience'`) is `xpack.digital_experience.enabled` (snake_case), whereas `digitalExperience.enabled` is the camelCase LaunchDarkly feature flag name. The dynamic factory capture records the actual config path `xpack.digital_experience.enabled`.
- **Two non-fatal error log lines during setup**: `securitySolutionServerless` logs two `[ERROR]` lines about empty `productTypes` because `config/serverless.yml` does not set `xpack.securitySolutionServerless.productTypes` (normally set by `config/serverless.security.yml`); setup completes cleanly without throwing or affecting SO type registration.

## Pattern Notes
- Top-level `scripts/*.js` files are checked by `@kbn/compat` for ES5 syntax (`var`, `function`), so keep CLI wrappers minimal and delegate TypeScript logic to a package module after `require('@kbn/setup-node-env')`.
- In `Root.preboot()`/`Root.setup()` without `start()`, shutting down cleanly without open handles requires `Server.stop()` to stop `coreUsageData`, `ElasticsearchService.stop()` to cancel `getClusterInfo$` retries before `shareReplay(1)`, and `FeatureFlagsService.stop()` to abort `setProviderWithRetries`.
