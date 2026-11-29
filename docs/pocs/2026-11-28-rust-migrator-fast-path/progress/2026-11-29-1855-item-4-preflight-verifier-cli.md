# Item 4 Progress: Read-Only Node.js Preflight Verifier & CLI Entrypoint

**Status:** PASS

## Files Changed

### New Package: `src/platform/packages/private/kbn-migrator-preflight-server/` (`@kbn/migrator-preflight-server`)
- `kibana.jsonc`, `package.json`, `tsconfig.json`, `jest.config.js`, `moon.yml`, `index.ts`
- `src/config_path.ts`: Safe nested config lookup (`isPlainRecord`, `getConfigPath`, `hasConfigPath`)
- `src/manifest.ts` + `src/manifest.test.ts`: Runtime `MigratorManifest` types (mirroring `migrator_manifest.ts` without importing devOnly test-helpers) and strict schema v1 validator/file loader
- `src/config_validator.ts` + `src/config_validator.test.ts`: All fail-closed static checks, `conditionalPredicates`, `appliedEnablementAliases` namespace conflicts, and `deprecatedEnablementAliases` (`rename`, `unused`, `custom`)
- `src/plugin_resolver.ts` + `src/plugin_resolver.test.ts`: Alias application (`xpack.uptime -> xpack.synthetics`), `allowedEnabledValues` validation, `allowlistPluginGroups` filtering (with `'common'` group parity), transitive `requiredPlugins` fixed-point pruning, active prefix resolution, and `wipTypes` fail-closed guard
- `src/tls_loader.ts` + `src/tls_loader.test.ts`: PEM cert/key/passphrase/CA loading, `verificationMode` (`none`/`certificate`/`full`), mutual-exclusivity checks, and lazy `await import('@kbn/crypto')` PKCS#12 keystore/truststore loading
- `src/es_client.ts` + `src/es_client.test.ts`: ES config parsing, transport-enforced `GET`-only guard before socket creation, single-pass host failover, auth/header validation
- `src/zdt_verifier.ts` + `src/zdt_verifier.test.ts`: Parallel `GET /` and `GET /<prefix>_*?ignore_unavailable=true` exact-match ZDT verification via `@kbn/core-saved-objects-utils-server`
- `src/ecs_logger.ts` + `src/ecs_logger.test.ts`: Zero-`moment-timezone` ECS JSON stdout logger (`@elastic/ecs/package.json` version, ISO-8601 UTC timestamp, `kibana.migrator.*`, credential redaction)
- `src/otlp_resources.ts`, `src/otlp_payload.ts`, `src/otlp_exporter.ts` + `src/otlp_exporter.test.ts`: OTel resource attributes parity, `telemetry.metrics.exporters` + `monitoring_collection` BWC gRPC resolution, direct OTLP/HTTP JSON export, lazy `await import('@opentelemetry/otlp-transformer')` (`proto`), lazy `await import('@opentelemetry/exporter-metrics-otlp-grpc')` + `await import('@grpc/grpc-js')` (`grpc`), and 1,000 ms bounded nonfatal flush timeout
- `src/run_preflight.ts` + `src/run_preflight.test.ts` + `src/hot_path_module_cache.test.ts` + `src/test_helpers.ts`: End-to-end orchestrator, fallback OTLP suppression, and mandatory hot-path `require.cache` assertion

### New CLI Entrypoint: `src/cli/migrator_preflight/`
- `dist.js`: Hardened production entrypoint at `'src/cli/*/dist.js'` depth (immediate `process.exitCode = 1`, `unhandledRejection`/`uncaughtException` handlers with credential scrubbing, `@kbn/setup-node-env/harden` without `apm.js`/OTel SDK, sets `process.exitCode = 0` only after verified noop + logging + OTLP flush)
- `dev.js`: Minimal repo-dev wrapper loading `@kbn/setup-node-env` then `./dist` (excluded from distributables by `!src/cli/*/dev.js`)
- `parse_argv.ts` + `parse_argv.test.ts`: Pure fail-closed CLI arg parser mirroring `cli.js`, `serve.js`, and `command.js`
- `yaml_reader.ts`, `config_loader.ts` + `config_loader.test.ts`: Lean YAML reader (`yaml` + `@kbn/safer-lodash-set`), `compilePreflightConfigStack`, `mergeWithReplaceArrays`, `readKeystoreFailClosed` (`hasPassword()` pre-check before `load()`), `mergeKeystoreLast`, and raw `userRawConfig` for OTLP parity
- `cli_migrator_preflight.ts`: CLI orchestrator wiring argv parsing, config/keystore loading, and `runMigratorPreflight`

### Workspace & Configuration Updates
- `src/cli/tsconfig.json`: Added `"migrator_preflight/**/*"` to `include` and `"@kbn/migrator-preflight-server"` to `kbn_references`
- `src/cli/moon.yml`: Updated via `node scripts/regenerate_moon_projects.js --update --filter @kbn/cli`
- `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`: Updated by `node scripts/kbn bootstrap`

## Decisions Not Dictated by Spec
1. **Lean YAML config stack loader instead of importing `@kbn/config` / `@kbn/utils` barrels:** Benchmarking `compile_config_stack.js` showed `@kbn/config` + `@kbn/utils` pulls `rxjs`, `joi`, `moment`, and `@kbn/config-schema` (731 modules, +130.9 ms load time, 96.1 MiB RSS). Implementing lean raw YAML loading with `yaml` + `@kbn/safer-lodash-set` + `@kbn/repo-info` preserved exact `read_config.ts` (`splitKey`, `getUnsplittableKey`, `${VAR:default}` substitution, prototype-pollution path checks), `compile_config_stack.js` ordering, and `getKeystore` path resolution while keeping the end-to-end pre-transpiled cold-start benchmark at **133.9 ms median wall time** (runs: 168.2, 133.9, 136.1, 130.5, 130.6 ms), **164.0 ms median CPU**, **92.4 MiB RSS**, and **392 loaded modules** (well under `< 500 ms` wall / `< 300 ms` CPU / `< 150 MiB` RSS budgets).
2. **`@elastic/ecs/package.json` for `ECS_VERSION`:** Importing the `@elastic/ecs` barrel loads the 1.2 MB `ecs_flat.js` dictionary (+8.7 ms, +8.3 MiB RSS). Importing `version` from `@elastic/ecs/package.json` keeps `ecs.version` (`"9.3.0"`) synchronized with the dependency at zero runtime cost.
3. **Static-literal dynamic `import()` for lazy optional dependencies:** Used `await import('@kbn/crypto')`, `await import('@opentelemetry/otlp-transformer')`, `await import('@opentelemetry/exporter-metrics-otlp-grpc')`, and `await import('@grpc/grpc-js')` so `ImportLocator` / `findUsedDependencies` traces them into distributable `package.json` while keeping all of them out of `require.cache` on the hot path.
4. **Cross-realm `ENOENT` detection in `loadManifestFromFile`:** Checked `(error as NodeJS.ErrnoException).code === 'ENOENT'` without requiring `error instanceof Error`, ensuring identical behavior in both native Node and Jest VM realms.
5. **Derived `SdkResourceMetrics` type from `@opentelemetry/otlp-transformer`:** Root `package.json` depends directly on `@opentelemetry/otlp-transformer` and `@opentelemetry/exporter-metrics-otlp-grpc`, not `@opentelemetry/sdk-metrics`. Deriving `SdkResourceMetrics` via `Parameters<(typeof ProtobufMetricsSerializer)['serializeRequest']>[0]` keeps dependencies clean and lint-compliant.

## Checks Run & Results
- `node scripts/kbn bootstrap` -> exit `0` (`@kbn/migrator-preflight-server` registered in workspace, package map, tsconfig paths, and pnpm lockfile)
- `node scripts/regenerate_moon_projects.js --update --filter @kbn/migrator-preflight-server` -> exit `0` (created `moon.yml`)
- `node scripts/regenerate_moon_projects.js --update --filter @kbn/cli` -> exit `0` (updated `src/cli/moon.yml`)
- `node scripts/type_check --project src/platform/packages/private/kbn-migrator-preflight-server/tsconfig.json` -> exit `0` (0.6s, 0 errors)
- `node scripts/type_check --project src/cli/tsconfig.json` -> exit `0` (2.5s, 0 errors)
- `node scripts/jest src/platform/packages/private/kbn-migrator-preflight-server` -> exit `0` (**10 suites passed, 97 tests passed**, 1.373s, including `hot_path_module_cache.test.ts`)
- `node scripts/jest src/cli/migrator_preflight` -> exit `0` (**2 suites passed, 23 tests passed**, 1.729s)
- `node scripts/eslint src/platform/packages/private/kbn-migrator-preflight-server src/cli/migrator_preflight` -> exit `0` (33 files linted via oxlint + eslint, 0 errors, 0 `@kbn/imports/*` violations)
- Local pre-transpiled cold-start benchmark (`node probe.js -> dist.js` against local HTTP mock ES, 5 cold runs): exit `0` on all 5 runs, median wall `133.9 ms`, median CPU `164.0 ms`, peak RSS `92.4 MiB`, `392` modules loaded.

## Issues
None.

## Pattern Notes
Nothing.
