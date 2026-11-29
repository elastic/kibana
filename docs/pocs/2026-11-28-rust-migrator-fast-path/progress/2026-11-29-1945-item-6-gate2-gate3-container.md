# Item 6: Gate 2 & Gate 3 Container Functional Parity Suite and ARM64 Benchmark

- **Status**: ESCALATE
- **Reason for Escalation**: Gate 3 functional parity passed 100% (75/75 scenarios across all 4 Serverless profiles with zero false noops). Gate 2 (120/120 runs exited 0 with verified ECS/OTLP/GET-only checks) passed peak RSS by a wide margin (max 97.7 MiB vs 150 MiB budget) but exceeded wall time (510 ms aggregate median vs 500 ms budget) and CPU time (520 ms aggregate median vs 300 ms budget) exclusively due to pre-existing subprocess-fork overhead in `src/dev/build/tasks/os_packages/docker_generator/resources/base/bin/kibana-docker` line 492 (`env_var=$(echo ${kibana_var^^} | tr . _)`), which consumes 340 ms wall / 350 ms CPU by itself before `bin/kibana` starts. The actual `bin/kibana -> node migrator_preflight/dist` fast path completes in 130 to 170 ms wall, 150 to 190 ms CPU, and 93 to 98 MiB RSS across all 4 profiles. Left `kibana-docker` untouched per scope and escalation rules pending coordinator decision.

## Files Added

All harness files live under `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/` (automatically excluded from production distributables by `BuildPackages`'s `excludeDirsByRel('scripts')`):

- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/assemble_image.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/docker_utils.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/mock_services.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/mock_es_responses.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/parity_assertions.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/parity_fixtures.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/parity_scenarios.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/fallback_override_scenarios.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/run_gate3_parity.mjs`
- `src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/run_gate2_benchmark.mjs`

## Decisions

- Built the Linux `arm64` test image on `node:24-slim` (`v24.22.3`, exact match to `.nvmrc`) with `tini` (`/bin/tini` via Debian usrmerge) and GNU `/usr/bin/time` (`wait4(2)` / `getrusage(RUSAGE_CHILDREN)`), `ENTRYPOINT ["/bin/tini", "--"]` without `-g`, `ENV ELASTIC_CONTAINER=true`, `USER 1000`, and `/usr/share/kibana/node/default/bin/node -> /usr/local/bin/node`.
- Transpiled the real runtime `@kbn/*` closure via `@swc/core` matching `BuildPackages` CommonJS production settings, bundled transitive third-party runtime `node_modules`, rendered `bin/kibana` and `bin/kibana_env` with Mustache (`serverless: true`), copied real `kibana-docker` and all 10 `config/serverless*.yml` + `config/node.options`, generated a fresh real manifest via `scripts/generate_migrator_manifest.js` into `os.tmpdir()`, and injected a deterministic mock `@kbn/cli/kibana/dist.js` marker script (`__MOCK_FULL_KIBANA__:`).
- Generated ephemeral 2048-bit SHA-256 CA, untrusted CA, SAN server cert, client cert, and PKCS#12 keystore/truststore purely in JS via `node-forge` for OpenSSL 3 + `@kbn/crypto` compatibility without external `openssl` CLI variance.
- Synchronized `SIGTERM` (`143`) and `SIGINT` (`130`) signal tests against mock ES `inFlightSlowRequests >= 1` via the admin API to eliminate timing races.
- Kept all generated manifests, certs, keystores, and Docker build contexts inside `os.tmpdir()`, cleaning up containers, networks, and temp dirs in `finally`.

## Gate 3 Container Functional Parity Results

- **Command**: `node src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/run_gate3_parity.mjs`
- **Result**: **75/75 passed, 0 failed** (zero false noops)
  - Verified noops: **9/9 passed** (`es`, `oblt` `complete`, `oblt` `logs_essentials` with `xpack.uptime.enabled: false` disabling `synthetics` plus mismatched `synthetics` metadata and `removedTypes` in `_meta`, `security` HTTP JSON OTLP, `security` protobuf OTLP, `vectordb`, same-version rollback, legacy pre-`10.0.0` stored version clamped to `10.0.0`, PKCS#12 keystore/truststore mTLS + multi-host failover).
  - Fail-closed fallbacks: **58/58 passed** (lagged `docVersions`, mapping mismatch, schema rollback, root field drift, missing index, missing global alias, missing version alias, alias collision, `v2`/partial/unknown indices, `convertingDocuments`, unknown stored types in `mappingVersions` and `docVersions`, active WIP type in injected manifest, `migrations.allowWipTypes`, all 5 conditional registration predicates, disallowed `xpack.spaces.enabled: false` and `xpack.mitreAttack.enabled: false`, `xpack.uptime` vs `xpack.synthetics` namespace conflict, all 6 deprecated/custom enablement aliases, all 20 unexpected migration/plugin/SO/ES/CLI overrides including `profiler`/`-h`/`-V`, password-protected `kibana.keystore` without stdin hang, corrupt and schema-mismatched manifests, untrusted CA TLS error, HTTP 401 with verified secret redaction, connection refused, and multi-role config & CLI overrides). All confirmed exact preserved exit code `42`, structured ECS fallback log, zero OTLP points, and `GET`-only ES traffic.
  - Launcher bypass & signal propagation: **8/8 passed** (toggle unset, toggle `false`, missing manifest, `ui` role, `background_tasks` role, multi-role env bypass, `SIGTERM` exiting `143` promptly without booting full Kibana, `SIGINT` exiting `130` promptly without hanging or booting full Kibana).

## Gate 2 Production-Sized ARM64 Container Benchmark Results

- **Command**: `node src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/run_gate2_benchmark.mjs`
- **Container Limits**: `--platform linux/arm64 --cpus=1 --memory=2g --cpu-shares=128`, 30 fresh containers per profile (120 runs total) against warm TLS mock ES (`verificationMode: full`) + live mock OTLP collector, full `tini -> /usr/bin/time -> kibana-docker -> bin/kibana -> node migrator_preflight/dist` chain.
- **Correctness**: 120/120 runs exited `0`, emitted ECS `Completed all migrations in Xms` (`fast_path`), sent strictly `GET`-only ES requests, and delivered OTLP histogram points.
- **Measured Numbers (unmodified `kibana-docker`)**:

| Profile | Runs | Wall p50 | Wall p95 | CPU p50 | CPU p95 | RSS p50 | RSS max | Budget Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `es` | 30 | 510 ms | 530 ms | 520 ms | 530 ms | 95.1 MiB | 97.5 MiB | FAIL (wall & CPU) |
| `oblt` | 30 | 510 ms | 520 ms | 510 ms | 520 ms | 94.9 MiB | 97.3 MiB | FAIL (wall & CPU) |
| `security` | 30 | 520 ms | 540 ms | 540 ms | 550 ms | 95.7 MiB | 97.7 MiB | FAIL (wall & CPU) |
| `vectordb` | 30 | 490 ms | 510 ms | 500 ms | 510 ms | 93.7 MiB | 94.2 MiB | FAIL (CPU) |
| `aggregate` | 120 | 510 ms | 540 ms | 520 ms | 550 ms | 95.0 MiB | 97.7 MiB | FAIL (wall & CPU) |

### Stage-by-Stage Breakdown & Root Cause

Measured inside the exact same `linux/arm64` container under `--cpus=1 --memory=2g --cpu-shares=128`:

| Stage | Wall | CPU (`user + sys`) | Peak RSS |
| --- | ---: | ---: | ---: |
| `kibana-docker` loop alone (unmodified line 492: `env_var=$(echo ${kibana_var^^} \| tr . _)`) | 340 ms | 350 ms (`260ms + 90ms`) | 2.9 MiB |
| `kibana-docker` loop alone with bash builtin (`env_var=${kibana_var^^}; env_var=${env_var//./_}`) | 0 ms | 0 ms (`0ms + 0ms`) | 2.9 MiB |
| `bin/kibana_env` sourcing alone | 0 ms | 0 ms | 1.4 MiB |
| `bin/kibana -> node migrator_preflight/dist` (`es`) | 130 ms | 170 ms (`140ms + 30ms`) | 95.0 MiB |
| `bin/kibana -> node migrator_preflight/dist` (`oblt`) | 160 ms | 160 ms (`140ms + 20ms`) | 94.8 MiB |
| `bin/kibana -> node migrator_preflight/dist` (`security`) | 170 ms | 190 ms (`170ms + 20ms`) | 95.3 MiB |
| `bin/kibana -> node migrator_preflight/dist` (`vectordb`) | 140 ms | 150 ms (`130ms + 20ms`) | 93.4 MiB |

Inside Node (`es` profile, 392 loaded modules):
- `node_start`: 0 ms, 43.5 MiB RSS
- `after @kbn/setup-node-env/harden` (loads `lodash` + `lodash/fp`): 31 ms, 72.4 MiB RSS
- `after require('@kbn/cli/migrator_preflight/cli_migrator_preflight')`: 51 ms, 82.0 MiB RSS
- `after full verification + ECS + live OTLP export`: 138 ms, 94.8 MiB RSS

### Recommended Next Step

Replace line 492 in `src/dev/build/tasks/os_packages/docker_generator/resources/base/bin/kibana-docker`:
- Current: `env_var=$(echo ${kibana_var^^} | tr . _)` (472 subshell + `tr` forks = 944 `fork`/`exec` calls per container start, costing 340 ms wall / 350 ms CPU).
- Proposed: `env_var=${kibana_var^^}; env_var=${env_var//./_}` (pure bash parameter expansion, already using bash 4 `${var^^}` on that line; drops `kibana-docker` overhead to 0 ms wall / 0 ms CPU and brings full container Gate 2 numbers to ~140 to 170 ms wall, ~150 to 190 ms CPU, ~95 MiB RSS across all 4 profiles).

## Validation Results

- `node scripts/eslint src/platform/packages/private/kbn-migrator-preflight-server/scripts/container_bench/` -> 0 errors (oxlint: 10 files linted successfully; eslint: 0 errors).
- `node scripts/type_check --project src/platform/packages/private/kbn-migrator-preflight-server/tsconfig.json` -> 0 errors.
- Docker cleanup verified: zero leftover `kbn-migrator-*` containers, networks, bench images, or temp dirs; `git status` shows only the new harness directory under `scripts/container_bench/`.

## Issues & Pattern Notes

- Nothing beyond the `kibana-docker` line 492 subprocess-fork bottleneck documented above.
