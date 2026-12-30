# Scout EDR real Fleet

Dedicated Scout root for Elastic Defend tests that enroll a **live Endpoint host**.

The default `test/scout/` config set has no Fleet Server and no VirtualBox/Multipass VM. Putting this suite there would either time out in the mocked-fleet Scout lane or skip the live-agent coverage that caught real Fleet regressions.

## What it runs

- Config set: `src/platform/packages/shared/kbn-scout/src/servers/configs/config_sets/edr_real_fleet/`
- Playwright UI: `shared_host/ui/playwright.config.ts` (`workers: 1`) — browser assertions
- Playwright API: `shared_host/api/playwright.config.ts` (`workers: 1`) — HTTP only, still enrolls a live host
- Playwright API: `tamper_protection/api/playwright.config.ts` (`workers: 1`) — HTTP only, enrolls a new host per test; stateful only; CI splits it into two jobs by spec file
- Host: Vagrant + VirtualBox on CI (`CI=true`), Multipass locally
- Fleet Server: Docker via `startFleetServerIfNecessary()` after Kibana is up

Specs are grouped in namespaces (`<namespace>/{ui,api}/`). `shared_host/` holds the specs that share one enrolled host per Playwright worker (`fixtures/enrolled_endpoint.ts`). Scout does not allow root-level `ui/` or `api/` next to namespaces, so new suites go in a namespace of their own.

All configs are listed in `.buildkite/scout_ci_config.yml` `excluded_configs` so default Scout discovery never picks them up. Each CI step starts Elasticsearch, Kibana, and Fleet Server once and runs its configs one after the other against them. Each config still creates its own Endpoint VMs.

## Local

Requires Multipass and Docker.

`run-tests --location local` starts Elasticsearch and Kibana with the `edr_real_fleet` config set, which it derives from the config path. Do not also leave `start-server` running — the two commands fight for the same ports.

Start servers and run tests in one step:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic \
  --config x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/playwright.config.ts
```

Local serverless Security (complete) uses the same Playwright config and a different server config:

```bash
node scripts/scout run-tests --location local --arch serverless --domain security_complete \
  --config x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/playwright.config.ts
```

The API project uses the same server config set and a different Playwright config:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic \
  --config x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/api/playwright.config.ts
```

To iterate against an already-running stack, start servers once:

```bash
node scripts/scout start-server --arch stateful --domain classic --serverConfigSet edr_real_fleet
```

Then run Playwright only:

```bash
node scripts/playwright test \
  --config x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/playwright.config.ts \
  --project local
```

Swap that config path for `shared_host/api/playwright.config.ts` to run the HTTP-only specs against the same stack.

To run the specs of one tamper protection CI job locally, pass its file filter to Playwright against the stack started above:

```bash
node scripts/playwright test \
  --config x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/tamper_protection/api/playwright.config.ts \
  tests/uninstall_agent_ --project local
```

This is what the `ECH - tamper uninstall` CI job runs. Use `tests/unenroll_agent_` for `ECH - tamper unenroll`. The CI script itself (`.buildkite/scripts/steps/test/scout_edr_real_fleet.sh`) only runs inside a Buildkite job: it downloads the CI Kibana build and calls `buildkite-agent`.

## CI

Not part of default Scout (`excluded_configs`). Agents use nested virtualization (`n2-highmem-4`), same class as Defend Workflows Cypress.

- **Targets:** four parallel jobs, each with its own stack and its own retry. `.buildkite/scripts/steps/test/scout_edr_real_fleet.sh <target> [group]` picks what a job runs:

  | Job | Target / group | Runs |
  | --- | --- | --- |
  | ECH - shared host | `stateful shared_host` | `shared_host` UI config, then `shared_host` API config |
  | ECH - tamper uninstall | `stateful tamper_uninstall` | `tamper_protection` API config, specs matching the filter `tests/uninstall_agent_` |
  | ECH - tamper unenroll | `stateful tamper_unenroll` | `tamper_protection` API config, specs matching the filter `tests/unenroll_agent_` |
  | Serverless | `serverless` | `shared_host` UI config, then `shared_host` API config |

  The tamper config is split by spec file because each spec boots its own Endpoint VM (~4 min), so the whole config takes ~30 min. Its specs are stateful only. The two filters are Playwright CLI file filters, passed as `node scripts/playwright test --config=... tests/uninstall_agent_`: regular expressions matched against the spec path, not shell globs. Put a new tamper spec directly in `tamper_protection/api/tests/` with a name starting `uninstall_agent_` or `unenroll_agent_`. The tamper jobs fail if a spec (also one in a subfolder) matches neither filter or both, so it cannot be skipped or run twice. Specs opt in with `@local-stateful-classic` and `@local-serverless-security_complete` (no cloud tag, so Scout does not schedule them against a real project).
- **PRs:** path-filtered (`fleet_packages.json`, Endpoint/EDR, response-actions, this suite, the default-root page objects it imports (`endpoint_list_page.ts`, `policy_settings.ts`), or its CI wiring) or labels `ci:scout-edr-real-fleet` / `ci:all-ui-test-suites`. Fleet plugin-only PRs do not upload this job.
  When a spec here imports another page object from `test/scout/**`, add that file to the lane's path filter in `.buildkite/scripts/pipelines/pull_request/pipeline.ts`.
- **Weekdays on `main`:** dedicated Buildkite pipeline `kibana / security solution / scout edr real fleet` (05:00 America/New_York, Mon–Fri). Failures go to `#security-defend-workflows-tests`.
- **Not** on every `kibana-security-solution-on-merge` run.
