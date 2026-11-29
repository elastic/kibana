# Item 5 Progress: Kibana Launcher (`bin/kibana`) Dispatch and Signal Handoff

**Status:** PASS

## Files Changed

### Modified
- `src/dev/build/tasks/bin/scripts/kibana`: Added a strictly POSIX `/bin/sh` `{{#serverless}}...{{/serverless}}` block immediately before the final `exec` that resolves `MANIFEST_PATH="${KBN_MIGRATOR_MANIFEST_PATH:-$KBN_DISTRIBUTION_ROOT/config_defaults/migrator-manifest.json}"`, gates on `KBN_MIGRATOR_FAST_PATH_ENABLED=true`, `NODE_ROLES='["migrator"]'`, and `[ -r "$MANIFEST_PATH" ]`, initializes `PREFLIGHT_PID=""` and arms `TERM` (`exit 143`) and `INT` (`exit 130`, forwarding `kill -TERM` per POSIX.1-2017 2.9.3.1) traps before spawning the background preflight child with `KBN_MIGRATOR_MANIFEST_PATH="$MANIFEST_PATH"` and `NODE_OPTIONS="$ALL_NODE_OPTIONS --unhandled-rejections=throw"`, exits `0` on preflight exit `0`, and clears traps (`trap - TERM INT`) before falling through to `exec` full Kibana on any non-zero non-signal exit.

### Added
- `src/dev/build/tasks/bin/kibana_migrator_fast_path.test.ts`: Automated POSIX `/bin/sh` execution suite (22 tests across all 10 required scenarios) rendering `bin/kibana` and `bin/kibana_env` via `CopyBinScripts` (`Mustache.render`) with real Node (`process.execPath`), covering `/bin/sh -n` checks (serverless and non-serverless), verified noop `exit 0`, fallback `exec` preserving PID/args/exit code and clean `NODE_OPTIONS`/`KBN_MIGRATOR_MANIFEST_PATH`, `SIGTERM` (`143`) and `SIGINT` (`130` with `SIGTERM` forwarding while child ignores `SIGINT`), toggle-off values, absent and unreadable manifest, custom `KBN_MIGRATOR_MANIFEST_PATH`, non-Serverless omission, non-migrator/malformed `NODE_ROLES`, and `--unhandled-rejections=throw` overriding `config/node.options`'s `--unhandled-rejections=warn`.

## Decisions Not Dictated by Spec
1. **Real Node binary via symlink in launcher tests:** Symlinked `process.execPath` to `node/default/bin/node` across all tests in `kibana_migrator_fast_path.test.ts` so every test exercises real `/bin/sh`, real `node` `NODE_OPTIONS` parsing, JSON argument/env capture, native signal handlers, and real unhandled promise rejection termination without shell-quoting ambiguity.
2. **Canonical `realpath` temp root and isolated `extendEnv: false`:** Canonicalized the temporary distribution directory with `realpath` (avoiding `/var` vs `/private/var` mismatches on macOS against `kibana_env`'s `cd "$DIR" && pwd`) and isolated child environments so inherited runner `NODE_OPTIONS` or `KBN_MIGRATOR_*` variables cannot affect tests.
3. **Used `withTimeout` from `@kbn/std` in signal tests:** Avoided uncleared `Promise.race` timers to satisfy `@kbn/eslint(no_uncleared_race_timeout)`.

## Checks Run & Results

1. **Launcher & `kibana_env` Jest tests (exact Definition of Done command):**
   - Command: `node scripts/jest src/dev/build/tasks/bin/kibana_env.test.ts src/dev/build/tasks/bin/kibana_migrator_fast_path.test.ts`
   - Result: Exit `0`, **2 suites passed, 120 tests passed** (34.766 s).
   - Also ran with `copy_bin_scripts_task.test.ts`: `node scripts/jest src/dev/build/tasks/bin/kibana_env.test.ts src/dev/build/tasks/bin/copy_bin_scripts_task.test.ts src/dev/build/tasks/bin/kibana_migrator_fast_path.test.ts` -> Exit `0`, **3 suites passed, 148 tests passed** (57.765 s).

2. **Scoped Type Check:**
   - Command: `node scripts/type_check --project src/dev/tsconfig.json`
   - Result: Exit `0`, 0 errors (`[tsc] exited with 0 after 2.3 seconds`).

3. **ESLint / Oxlint:**
   - Command: `node scripts/eslint src/dev/build/tasks/bin/kibana_migrator_fast_path.test.ts`
   - Result: Exit `0`, 1 file linted via oxlint + eslint, 0 errors, 0 warnings.

4. **POSIX `/bin/sh -n` Syntax Check (Serverless and Non-Serverless):**
   - Rendered `src/dev/build/tasks/bin/scripts/kibana` via `Mustache.render` with `serverless: true` and `serverless: false` and ran `/bin/sh -n` on both outputs.
   - Result: Exit `0` (`sh -n OK for serverless=true`, `sh -n OK for serverless=false`).

5. **Distributable Dependency Tracing Verification (`findUsedDependencies` / Evaluation #5):**
   - Compiled the full reachable `@kbn/*` closure from `src/cli/migrator_preflight/dist.js` using SWC `getNodeSwcConfig(..., { production: true })` (matching `BuildPackages`), verified `globby(['src/cli/*/dist.js', 'src/cli*/dist.js'])` matches `src/cli/migrator_preflight/dist.js` (`true`), verified zero unresolved imports across all 44 visited JS files and 8 compiled `@kbn/*` packages, and ran `findUsedDependencies(transformedDeps, tmpRoot, [])` isolated to `src/cli/migrator_preflight/dist.js`.
   - Exact traced dependencies (`20` total, `devOnly` packages pulled: `[]`):
     - `@elastic/ecs: 9.3.0`
     - `@grpc/grpc-js: 1.14.6`
     - `@kbn/cli: file:src/cli`
     - `@kbn/core-saved-objects-utils-server: file:src/core/packages/saved-objects/utils-server`
     - `@kbn/crypto: file:src/platform/packages/shared/kbn-crypto`
     - `@kbn/migrator-preflight-server: file:src/platform/packages/private/kbn-migrator-preflight-server`
     - `@kbn/projects-solutions-groups: file:src/platform/packages/private/kbn-projects-solutions-groups`
     - `@kbn/repo-info: file:src/platform/packages/shared/kbn-repo-info`
     - `@kbn/safer-lodash-set: file:src/platform/packages/shared/kbn-safer-lodash-set`
     - `@kbn/setup-node-env: file:src/setup_node_env`
     - `@opentelemetry/api: 1.9.1`
     - `@opentelemetry/exporter-metrics-otlp-grpc: 0.223.0`
     - `@opentelemetry/otlp-transformer: 0.223.0`
     - `@swc/helpers: 0.5.19`
     - `fast-deep-equal: 3.1.3`
     - `lodash: 4.18.1`
     - `node-forge: 1.4.2`
     - `semver: 7.8.5`
     - `uuid: 14.0.3`
     - `yaml: 2.9.1`

## Issues
None.

## Pattern Notes
Nothing.
