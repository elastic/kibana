---
name: security-scout-best-practices-reviewer
description: >
  Security Solution add-on for the general reviewer, run after it. Use when reviewing Scout tests or
  helpers under x-pack/solutions/security/, running a pre-PR check on Security Solution Scout code,
  or reviewing a Cypress-to-Scout migration in that area.
---

# Security Solution — Scout Best Practices Reviewer (Additive)

**Additive checks for Security Solution Scout tests.**

Run the general `scout-best-practices-reviewer` first, then apply this Security-specific checklist. This skill supplements rather than replaces the general review: its severity levels, **Files to skip**, and output format apply here too (callers such as Libra or CI bots supply their own output format).

## Step 0 — Read what exists, don't trust memory

The Security Scout surface (API services, page objects, roles, namespaces) changes often. **Never rely on a list written in a skill or from memory** — a stale list produces wrong "build a new helper" or "wrong namespace" findings. Run this first and use its output as ground truth for every reuse and placement finding below:

```bash
bash x-pack/solutions/security/plugins/security_solution/.agents/skills/security-scout-best-practices-reviewer/scripts/list_scout_surfaces.sh
```

It prints the `apiServices.*` keys and methods, `pageObjects.*` files, `browserAuth.*` login helpers, the namespaces under `security_solution/test/scout/` (with spec counts and `ui`/`api` sub-dirs), and the other Scout config dirs in the security solution. If it cannot run, list the same directories yourself (paths below) — a failed lookup is not evidence that something is absent.

Severity: use the general skill's `blocker` / `major` / `minor` / `nit`. Suggested defaults for the items below are in brackets.

## Security-specific checklist

### Page objects — use and placement  [see severities below]

**Where a new page object goes** (apply general **Critical check 7**; decide by who can reuse its elements and actions):

- **Only reusable in the Security Solution application** → `kbn-scout-security/src/playwright/fixtures/test/page_objects/`, registered via the `pageObjects` fixture so specs access it as `pageObjects.myPage`.
- **Reusable beyond Security** (it wraps a Kibana component or screen that other solutions or plugins also render) → `@kbn/scout`, not `kbn-scout-security`. Ask the author to move it.
- **Used by a single plugin's tests only** → keep it plugin-local under that plugin's `test/scout*/**/fixtures/page_objects/`.

Before accepting a new one, check the script output for an existing page object covering the same screen. For consumer counts run `node scripts/scout audit`.

- **`blocker`** — a new page object is not registered in the `pageObjects` fixture, or a PR renames or removes an existing `pageObjects.<key>` (breaks every consumer; ask for the key to stay).
- **`major`** — a **new or edited test** does not use `pageObjects` where it should: the interaction is multi-step or repeated across specs, or a page object already covers that screen (see the script output), yet the spec drives raw locators or re-implements the steps. Short inline locator calls for a simple one-off assertion are fine (see the general skill's **Page objects** checklist item). Also `major`: a new page object duplicates an existing one or a class name that already exists in another Scout location.
- **`minor`** — a page object sits in the wrong package but works (e.g. elements and actions reusable beyond Security placed in `kbn-scout-security` instead of `@kbn/scout`, or code several plugins use kept in one plugin).

### Data cleanup — Security Solution resources  [`major` by default; `blocker` when a collision is shown]

Flag missing cleanup — leaked state breaks parallel tests. Severity: `major` when cleanup is missing or incomplete but you cannot show it hurting another suite; `blocker` when you can point to a concrete collision — a fixed literal name another suite also uses, a broad `deleteAll()` / `deleteByQuery` in the default space of a sequential suite, or settings, feature flags, or index templates changed and never reverted. Apply general **Critical checks 5 and 6**; this section only says where to find the cleanup helper.

For every resource the suite creates, look in the script output for the matching `apiServices.*` method (`delete*`, `deleteAll`, `cleanup*Fixture`) and expect the suite to use it in `afterAll` / `afterEach`. If the service for that resource has no cleanup method, or no service exists, expect `kbnClient` / `esClient` with id/name-based deletes. Do not flag a missing helper as the author's omission when the output shows none exists. Typical Security resources: detection rules and alerts, timelines and templates, exception lists and items, Entity Store and watchlists, cloud connectors and package policies, cases, Risk Engine, Asset Criticality, endpoint policies, Fleet agents.

**Scope of the `deleteAll()` helpers.** `detectionRule`, `detectionAlerts`, and `timeline` `deleteAll()` are scoped to the worker's space only when the spec runs with `spaceTest` / `scoutSpace` (detection alerts wipe the whole `.alerts-security.alerts-<space>` index with `match_all`). That is safe in a parallel space. In a sequential `test` suite they run against the **default** space and remove every rule/alert/timeline there, including data other suites may own — apply general **Critical check 6**: acceptable only when the suite owns that data, otherwise delete by id.

### Package imports  [minor]

- Import `spaceTest`, `test`, and `tags` from `@kbn/scout-security` — not from `@kbn/scout`
- Import UI assertions from `@kbn/scout-security/ui` and API assertions from `@kbn/scout-security/api` (not the main entry point)
- Import page objects and API services from `@kbn/scout-security` when they exist there

### Auth and roles  [`blocker` for unjustified admin; otherwise `minor`]

Read the available helpers from the script output (`browserAuth.*`, defined in `kbn-scout-security/.../browser_auth/index.ts`) — don't assume a fixed set. Pick by intent:

- **Default:** the platform-engineer helper (standard CRUD privileges)
- **Read-only / RBAC testing:** the analyst-tier helpers
- **A named role-specific helper exists** (rule author, SOC manager, endpoint roles, …): use it
- **Any role defined in `roles.yml` with no named helper:** `loginAsSecurityRole('role_name')`
- **Ad-hoc privileges:** `loginWithCustomRole(roleDescriptor)`

Flag **new** uses of `loginAsAdmin()` — admin masks RBAC regressions and doesn't reflect real usage. Admin is acceptable only when one of these holds:

- the test is exercising admin behaviour (admin-only features or privileges), or
- the admin session is used only to create or clean up data (setup/teardown), not for the interactions and assertions under test.

Otherwise it is a `blocker`: use the least-privileged helper that still exercises the behaviour under test. Existing admin logins in untouched code are not in scope for the PR. Prefer a named helper over `loginAsSecurityRole('<same role>')` when one exists; a wrong or missing role choice that is not admin is `minor`.

### Tags  [major when wrong]

Verify the test is tagged for the deployment targets it actually covers — stateful-only, serverless-only, or both. Flag missing tags or tags that don't match the test's scope. Stateful runs use `tags.stateful.classic`. A test that needs the Security solution view must also call `scoutSpace.setSolutionView('security')`; deployment tags do not configure a space's solution view.

Serverless Security tiers are `tags.serverless.security.complete`, `.essentials`, `.ease`, and `.all` (an aggregate of the other three — don't combine it with individual tiers). **Default to `security.complete`** for functionality available across tiers. Use `essentials` / `ease` only when the test covers behaviour specific to that tier (a feature that is or isn't available, or behaves differently). Don't blanket-tag every tier "to be safe". Note: CI target discovery (`getServerRunFlagsFromTags` in `kbn-scout/src/tests_discovery/tag_utils.ts`) currently runs only `security_complete`; the `essentials` and `ease` targets are commented out, so tier-specific tags are not yet executed in CI — mention this when a PR relies on them for coverage. See `docs/extend/testing/deployment-tags.md`.

### API services reuse  [see severities below]

Before suggesting or accepting a new API service, check the script output: the service may already exist. If a new API service is added, verify it:
1. Lives in `kbn-scout-security/src/playwright/fixtures/worker/apis/`
2. Exports from the `apis/index.ts` barrel
3. Registers in `SecurityApiServicesFixture` (types), `parallel_run_fixtures.ts`, and `single_thread_fixtures.ts`
4. Resolves the space from `scoutSpace` (`/s/<id>` base path or space-suffixed index) so it is parallel-safe, and offers an idempotent cleanup method where it creates state

- **`blocker`** — missing export or registration (steps 2–3), or a rename/removal of an existing `apiServices.<key>`.
- **`major`** — a new service duplicates an existing one, or a new or edited test calls the endpoint with raw `kbnClient` / `esClient` where a service already covers it; or a service that is not parallel-safe (step 4).
- **`minor`** — a service sits in the wrong place but works.

### Test placement  [`minor` for a wrong namespace; `major` when selective testing skips it on relevant PRs; `blocker` when no config picks the spec up]

Main Security Solution Scout specs live under `x-pack/solutions/security/plugins/security_solution/test/scout/<namespace>/`. List the namespaces with the script rather than assuming a set (there are currently 17, including `detection_engine`, the `edr_*` family, `entity_analytics`, `flyout`, `onboarding`, `overview`, and `security_integrations`).

- Layout inside a namespace: `ui/parallel_tests/` (parallel, `spaceTest`), `ui/tests/` (sequential), `api/tests/`; shared helpers go in `common/` where a namespace has one
- Each `ui`/`api` dir has its own `playwright.config.ts`; a new spec must be picked up by it (general **Critical check 4**, "verify wiring"). A spec no config picks up never runs — `blocker`. A spec that runs but sits in a package that doesn't own or depend on the code under test, so selective testing skips it on the PRs that change that code, is general **Critical check 2** — `major`. A spec in a namespace that doesn't match its source scope is `minor`.
- There is no root-level `test/scout/ui/` or `test/scout/api/` in `security_solution` — don't add one
- Other Scout config dirs exist beside it for special server configs or plugins (`test/scout_alertzero`, `test/scout_edr_real_fleet`, `test/scout_cps_local`, …, plus `discoveries/test/scout`, `security_solution_serverless/test/scout`, `cloud_security_posture/test/scout_cspm_agentless`). A new `test/scout_<name>/` dir is general **Critical check 1** (custom server config) — ask whether an existing set fits
- Timeline UI tests belong in `security_solution/test/scout/timelines/ui/` — the `timelines` plugin only has server-side saved object definitions and APIs
- If a test sits in a namespace that doesn't match its source scope (e.g. a flyout test landed in `entity_analytics/`), flag it — see the **Namespace selection** section of `security-cypress-to-scout-migration` for the source-scope table and creation criteria (that table is maintained there and may lag the directory listing; the directory listing wins)
- When suggesting a split of an oversized spec, keep the new files in the same `test/scout/<namespace>/` directory as the original. Apply the general one-role-one-flow check (**Critical check 8**).

## Migration parity (Security-specific additions)  [follow the general skill's parity severities]

Run the general skill's **Migration parity analysis** (the depth section behind **Critical check 4** in `scout-best-practices-reviewer`) with the removed **Cypress** specs as the baseline. Its detection wording mentions FTR; for Security, a migration is a PR that removes or changes Cypress `*.cy.ts` specs alongside new or changed Scout specs. Apply its rules unchanged: read each removed spec's body, quote the old `describe` / `it` titles you claim were lost, never infer coverage from a path, and flag only major drops.

Security Cypress wiring, for establishing which environments the old test ran in:
- Specs live in `x-pack/solutions/security/test/security_solution_cypress/cypress/e2e/**/*.cy.ts` and `security_solution/public/management/cypress/e2e/` (endpoint/EDR)
- There is no `loadTestFile()` / FTR index; the Cypress config(s) (`cypress_ci*.config.ts`, `cypress_serverless*.config.ts`) select specs through `specPattern`, and tags (`@ess`, `@serverless`, `@serverlessQA`) decide the environments
- A spec tagged `@serverlessQA` is not to be deleted just because Scout or API/unit covers the behaviour — Cypress stays until Scout is in the Kibana QA gate (see `security-cypress-to-scout-migration`). Flag its removal as a parity issue

Then check these in addition (and only flag what the old Cypress test actually did — quote it):

- Cypress `{ force: true }` replaced with proper waits or `dispatchEvent('click')` (not silently removed)
- `cy.task('esArchiverLoad')` for system indices replaced with `kbnClient` or `apiServices` (not `esArchiver`)
- `@serverless` / `@ess` Cypress tags mapped to Scout deployment tags (see **Tags** above)
- Cleanup added for all resources the Cypress test created (Cypress relied on clean env per spec)

## Skill improvement

After a review, suggest an update **only** when you found something this skill and the general skill do not already cover:

- **New review checklist item** — a Security-specific pattern worth verifying
- **A structural change that the script cannot discover** — e.g. a new convention, not just a new service or namespace (those are picked up by `scripts/list_scout_surfaces.sh` automatically)

Prompt the user: _"During this review I learned [X]. Want me to add it to the skill so future reviews benefit?"_ If nothing qualifies, say nothing.
