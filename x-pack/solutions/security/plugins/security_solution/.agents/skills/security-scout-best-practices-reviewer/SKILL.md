---
name: security-scout-best-practices-reviewer
description: >
  Security Solution add-on for the general reviewer, run after it. Use when reviewing Scout tests or
  helpers in x-pack/solutions/security/ (security_solution, kbn-scout-security, discoveries,
  security_solution_serverless), running a pre-PR check on Security Solution Scout code, or
  reviewing a Cypress-to-Scout migration in that area.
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

### Page objects — Security-specific placement  [minor]

New page objects belong in `kbn-scout-security/src/playwright/fixtures/test/page_objects/`, registered via the `pageObjects` fixture so specs access them as `pageObjects.myPage`. Before accepting a new one, check the script output for an existing page object covering the same screen (apply general **Critical check 7**).

### Data cleanup — Security Solution resources  [major when missing]

Flag missing cleanup — leaked state breaks parallel tests. Apply general **Critical checks 5 and 6**; this section only maps Security resources to the helper that cleans them. Prefer a service method from the script output; if none exists, use `kbnClient` / `esClient` with id/name-based deletes.

| Resource | Cleanup |
|----------|---------|
| Detection rules | `apiServices.detectionRule.deleteAll()` |
| Detection alerts | `apiServices.detectionAlerts.deleteAll()` |
| Timelines / templates | `apiServices.timeline.deleteAll()` |
| Endpoint artifacts (exception lists/items) | `apiServices.endpointArtifacts.deleteItem()` / `deleteList()` / `deleteAll(listIds)` |
| Entity Store / watchlists | `apiServices.entityAnalytics.deleteEntityStoreEngines()` / `deleteEntityStoreEntries()` / `deleteWatchlist()` |
| Cloud connectors / package policies | `apiServices.cloudConnectorApi.deleteAllCloudConnectors()` / `deleteAllPackagePolicies()` |
| Analyzer, correlations, host, network, prevalence, user fixtures | the matching `cleanup*Fixture()` method |
| Cases, Risk Engine, Asset Criticality, endpoint policies, Fleet agents | no helper — `kbnClient` / `esClient`, id-based |

**Scope of the `deleteAll()` helpers.** `detectionRule`, `detectionAlerts`, and `timeline` `deleteAll()` are scoped to the worker's space only when the spec runs with `spaceTest` / `scoutSpace` (detection alerts wipe the whole `.alerts-security.alerts-<space>` index with `match_all`). That is safe in a parallel space. In a sequential `test` suite they run against the **default** space and remove every rule/alert/timeline there, including data other suites may own — apply general **Critical check 6**: acceptable only when the suite owns that data, otherwise delete by id.

### Package imports  [minor]

- Import `spaceTest`, `test`, and `tags` from `@kbn/scout-security` — not from `@kbn/scout`
- Import UI assertions from `@kbn/scout-security/ui` and API assertions from `@kbn/scout-security/api` (not the main entry point)
- Import page objects and API services from `@kbn/scout-security` when they exist there

### Auth and roles  [minor; `major` if the test hides an RBAC regression]

Read the available helpers from the script output (`browserAuth.*` in `kbn-scout-security/.../browser_auth/index.ts`) rather than a fixed table. Common ones:

| Helper | When to use |
|--------|-------------|
| `loginAsPlatformEngineer()` | Default — standard CRUD privileges |
| `loginAsT1Analyst()` / `loginAsT2Analyst()` / `loginAsT3Analyst()` | Analyst tiers, read-only and RBAC testing |
| `loginAsRuleAuthor()`, `loginAsDetectionsAdmin()`, `loginAsSocManager()`, `loginAsThreatIntelligenceAnalyst()` | Role-specific flows |
| `loginAsEndpointOperationsAnalyst()`, `loginAsEndpointPolicyManager()` | Endpoint / EDR flows |
| `loginAsSecurityRole('role_name')` | Any role defined in `roles.yml` without a named helper |
| `loginWithCustomRole(roleDescriptor)` | Ad-hoc RBAC with inline descriptors |

Flag **new** uses of `loginAsAdmin()` — prefer the least-privileged helper that still exercises the behaviour under test, since admin masks RBAC regressions and doesn't reflect real usage. Admin is acceptable only when the test genuinely requires it. Existing admin logins in untouched code are not in scope for the PR. Prefer a named helper over `loginAsSecurityRole('<same role>')` when one exists.

### Tags  [major when wrong]

Verify the test is tagged for the deployment targets it actually covers — stateful-only, serverless-only, or both. Flag missing tags or tags that don't match the test's scope. Stateful runs use `tags.stateful.classic`. A test that needs the Security solution view must also call `scoutSpace.setSolutionView('security')`; deployment tags do not configure a space's solution view.

Serverless Security tiers are `tags.serverless.security.complete`, `.essentials`, `.ease`, and `.all` (an aggregate of the other three — don't combine it with individual tiers). **Default to `security.complete`** for functionality available across tiers. Use `essentials` / `ease` only when the test covers behaviour specific to that tier (a feature that is or isn't available, or behaves differently). Don't blanket-tag every tier "to be safe". Note: CI target discovery (`getServerRunFlagsFromTags` in `kbn-scout/src/tests_discovery/tag_utils.ts`) currently runs only `security_complete`; the `essentials` and `ease` targets are commented out, so tier-specific tags are not yet executed in CI — mention this when a PR relies on them for coverage. See `docs/extend/testing/deployment-tags.md`.

### API services reuse  [minor]

Before suggesting or accepting a new API service, check the script output: the service may already exist (e.g. `endpointArtifacts`, `attackDiscovery`, `threatIntelligence`, `host`, `network`, `user`, `prevalence`, `correlations`, `analyzer`). If a new API service is added, verify it:
1. Lives in `kbn-scout-security/src/playwright/fixtures/worker/apis/`
2. Exports from the `apis/index.ts` barrel
3. Registers in `SecurityApiServicesFixture` (types), `parallel_run_fixtures.ts`, and `single_thread_fixtures.ts`
4. Resolves the space from `scoutSpace` (`/s/<id>` base path or space-suffixed index) so it is parallel-safe, and offers an idempotent cleanup method where it creates state

### Test placement  [minor; `major` if the spec lands where selective testing won't run it]

Main Security Solution Scout specs live under `x-pack/solutions/security/plugins/security_solution/test/scout/<namespace>/`. List the namespaces with the script rather than assuming a set (there are currently 17, including `detection_engine`, the `edr_*` family, `entity_analytics`, `flyout`, `onboarding`, `overview`, and `security_integrations`).

- Layout inside a namespace: `ui/parallel_tests/` (parallel, `spaceTest`), `ui/tests/` (sequential), `api/tests/`; shared helpers go in `common/` where a namespace has one
- Each `ui`/`api` dir has its own `playwright.config.ts`; a new spec must be picked up by it (general **Critical check 4**, "verify wiring")
- There is no root-level `test/scout/ui/` or `test/scout/api/` in `security_solution` — don't add one
- Other Scout config dirs exist beside it for special server configs or plugins (`test/scout_alertzero`, `test/scout_edr_real_fleet`, `test/scout_cps_local`, …, plus `discoveries/test/scout`, `security_solution_serverless/test/scout`, `cloud_security_posture/test/scout_cspm_agentless`). A new `test/scout_<name>/` dir is general **Critical check 1** (custom server config) — ask whether an existing set fits
- Timeline UI tests belong in `security_solution/test/scout/timelines/ui/` — the `timelines` plugin only has server-side saved object definitions and APIs
- If a test sits in a namespace that doesn't match its source scope (e.g. a flyout test landed in `entity_analytics/`), flag it — see the **Namespace selection** section of `security-cypress-to-scout-migration` for the source-scope table and creation criteria (that table is maintained there and may lag the directory listing; the directory listing wins)
- When suggesting a split of an oversized spec, keep the new files in the same `test/scout/<namespace>/` directory as the original. Apply the general one-role-one-flow check (**Critical check 8**).

## Migration parity (Security-specific additions)  [follow the general skill's parity severities]

When reviewing a Cypress-to-Scout migration, check these in addition to the migration parity analysis (and only flag what the old Cypress test actually did — quote it):

- Cypress `{ force: true }` replaced with proper waits or `dispatchEvent('click')` (not silently removed)
- `cy.task('esArchiverLoad')` for system indices replaced with `kbnClient` or `apiServices` (not `esArchiver`)
- `@serverless` / `@ess` Cypress tags mapped to Scout deployment tags (see **Tags** above)
- Cleanup added for all resources the Cypress test created (Cypress relied on clean env per spec)

## Skill improvement

After a review, suggest an update **only** when you found something this skill and the general skill do not already cover:

- **New review checklist item** — a Security-specific pattern worth verifying
- **A structural change that the script cannot discover** — e.g. a new convention, not just a new service or namespace (those are picked up by `scripts/list_scout_surfaces.sh` automatically)

Prompt the user: _"During this review I learned [X]. Want me to add it to the skill so future reviews benefit?"_ If nothing qualifies, say nothing.
