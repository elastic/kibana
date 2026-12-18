---
name: security-cypress-to-scout-migration
description: >
  Security Solution specific extensions for Cypress-to-Scout migration. Adds Security Solution
  conventions, paths, packages, roles, and API services on top of the general cypress-to-scout-migration
  skill. Use when: (1) migrating a Security Solution Cypress test (.cy.ts) to Scout, (2) working in
  x-pack/solutions/security/ and asked about Cypress-to-Scout migration, (3) need Security-specific
  Scout tags, roles, or API services for a migration, (4) asked about MKI pipelines for Security Solution.
---

# Security Solution — Cypress to Scout Migration (Additive)

**This skill extends `cypress-to-scout-migration`.** Read the general skill first for the full triage and migration workflow. This skill only adds Security Solution specific conventions.

## Best practices priority

When guidance from different sources conflicts:

1. **Security Solution conventions** (this skill) — highest weight
2. **General migration skill** (cypress-to-scout-migration)
3. **Scout framework skills** (scout-ui-testing, scout-api-testing, scout-best-practices-reviewer, security-scout-best-practices-reviewer)
4. **General Kibana conventions** (AGENTS.md)

## Additional sub-skills

- **REQUIRED:** run `scout-best-practices-reviewer`, then `security-scout-best-practices-reviewer`, against every migrated test before submitting the PR
- **ON FLAKY TESTS:** flaky-test-doctor (co-located in this plugin's `.agents/skills/`, when source test is flaky/skipped)

## Triage: flakiness risk assessment (Gate 4)

The general skill's Gate 4 has two parts — use the flaky-test-doctor for deeper analysis:

- **Gate 4a (current status):** If the test is skipped or known-flaky, read the `flaky-test-doctor` skill and follow its analysis framework (Steps 0-5) to determine root cause before deciding whether to migrate, fix, or delete.
- **Gate 4b (risk scan):** Use the general skill's `references/flakiness-risk-patterns.md` for the pattern catalog. Additionally, check the flaky-test-doctor's `references/common-flaky-patterns.md` for Cypress-specific anti-patterns — if any are present in the source test, they indicate app-level timing issues. Fix before migration; do not paper over in the Scout rewrite.

## Security Solution paths and packages

| What | Path / Package |
|------|---------------|
| Cypress tests | `x-pack/solutions/security/test/security_solution_cypress/cypress/e2e/` |
| Scout tests | `x-pack/solutions/security/plugins/security_solution/test/scout/` |
| Scout package | `@kbn/scout-security` (imports: `spaceTest`, `test`, `tags`, `expect`) |
| API integration | `x-pack/solutions/security/test_suites/test-suites-security-solution-apis/` |
| Unit tests | Co-located with source (`*.test.ts`, `*.test.tsx`) |

## Triage: where to search for duplicates (Gate 1)

If the Cypress test is tagged `@serverlessQA`, do not delete it because Scout or API/unit already covers the same behavior. Keep Cypress until Scout is in the Kibana QA gate. This overrides the general skill's Gate 1 "Scout covers it → delete Cypress."

Search these locations by domain:

| Domain | API integration test path |
|--------|--------------------------|
| Detection rules / alerts | `test_suites/test-suites-security-solution-apis/test_suites/detections_response/` |
| Entity Analytics | `test_suites/test-suites-security-solution-apis/test_suites/entity_analytics/` |
| Endpoint / EDR | `test_suites/test-suites-security-solution-apis/test_suites/edr_workflows/` |
| Timeline / Saved Objects | `test_suites/test-suites-security-solution-apis/test_suites/investigation/` |
| Lists / Exceptions | `test_suites/test-suites-security-solution-apis/test_suites/lists_and_exception_lists/` |
| GenAI / AI Assistant | `test_suites/test-suites-security-solution-apis/test_suites/genai/` |
| AI4DSOC | `test_suites/test-suites-security-solution-apis/test_suites/ai4dsoc/` |
| SIEM Migrations | `test_suites/test-suites-security-solution-apis/test_suites/siem_migrations/` |
| Explore (hosts, network, users) | `test_suites/test-suites-security-solution-apis/test_suites/explore/` |
| Cases | Separate `x-pack/platform/test/cases_api_integration/` suite |

All paths relative to `x-pack/solutions/security/`. Also check unit tests co-located with the source component.

## Triage: layer guidance by domain (Gate 2)

| Domain / Feature | Typical right layer | Rationale |
|-----------------|-------------------|-----------|
| Detection rules CRUD | API test | Comprehensive API integration coverage exists |
| Rule execution + alert generation | API test | Validated by detections_response API tests |
| Alert table interactions (filter, sort, bulk) | Scout UI | User workflow, requires browser |
| RBAC on UI elements (disabled buttons, tooltips) | Scout UI | Permission-gated UI behavior |
| Timeline creation / editing | Scout UI | UI-heavy, limited API test coverage |
| Entity store / risk engine setup | API test | API tests exist; UI only for dashboard verification |
| Exception list CRUD | API test | Full API coverage exists |
| Exception list management page | Scout UI | User workflow on management UI |
| Cases CRUD | API test | Cases API tests cover CRUD |
| Cases UI workflows (attach alert, add comment) | Scout UI | User workflow |
| Navigation / page loading | Consider deletion | Low value — usually covered implicitly |

When in doubt: if the Cypress test primarily calls `cy.request()` for setup and only clicks one button to verify, it likely belongs at the API layer.

## Templates

- **Page object:** `assets/page_object_template.md`
- **API service:** `assets/api_service_template.md`

All paths relative to this skill's directory.

## Namespace selection — where does the test belong?

Before scaffolding, decide which namespace the migrated test belongs in.
**Primary rule: namespaces track feature areas**, not teams — one team commonly owns several namespaces (e.g. `@elastic/security-investigations` owns `agent_builder`, `flyout`, `timelines`, and `workflows`).

### Add to an existing namespace when:

The feature under test lives inside a source directory already covered by an existing namespace (see table below). A different owning team is a secondary / reinforcing signal, not a primary criterion.

Existing namespaces and their source scope:

| Namespace | Source scope | `api/`? |
|-----------|-------------|---------|
| `agent_builder` | `public/agent_builder/` | no |
| `entity_analytics` | `public/entity_analytics/` | yes |
| `exceptions` | `public/exceptions/` | no |
| `flyout` | `public/flyout_v2/` | no |
| `reports` | `public/reports/` | no |
| `threat_intelligence` | `public/threat_intelligence/` | no |
| `timelines` | `public/timelines/` | no |
| `workflows` | `public/workflows/` | no |

> The source scope column shows the UI (`public/`) anchor. API tests for a feature belong in the **same namespace** as its UI tests — the namespace tracks the feature area, not the code layer (e.g., entity analytics API tests live in `entity_analytics/api/` alongside the UI tests).

### Create a new namespace when:

- The feature source lives in a top-level directory under `public/` **not covered** by any row above (e.g., `public/asset_inventory/` → new namespace `asset_inventory`). Separate v2/v3 rewrites of an existing feature area (e.g. `public/flyout_v2/`) belong in the parent namespace, not a new one. For server-only features with no `public/` counterpart, use the directory name under `server/lib/` as the namespace anchor (e.g., `server/lib/machine_learning/` → namespace `machine_learning`). ⚠️ Exception: `server/lib/timeline` (singular) maps to the existing `timelines` namespace — do not create a new `timeline` namespace.
- There are **3 or more test specs** — single tests do not justify a new Playwright config with its own fixtures tree.

A different owning team reinforces the decision but is not required on its own.

### How to create a new namespace (3 required steps):

1. **Create the directory structure.** Run `node scripts/scout generate --path x-pack/solutions/security/plugins/security_solution --type ui --namespace <name>` (use `--type api` or `--type both` if API tests are also needed). This scaffolds `test/scout/<name>/{ui,api}/` with the correct config files.
2. **Generate and commit the config manifest.** Run `node scripts/scout update-test-config-manifests` from the repo root. This writes `.meta/(ui|api)/*.json` under the namespace dir. Without it, CI discovery and selective testing will not see the new config. Commit the generated file.
3. **Add a CODEOWNERS entry.** Add `/x-pack/solutions/security/plugins/security_solution/test/scout/<namespace>/ @elastic/<team>` to `.github/CODEOWNERS`. If omitted, ownership falls through to the umbrella entry `@elastic/security-engineering-productivity` — easy to forget (the `exceptions` namespace currently has no dedicated entry for this reason).

> **No `.buildkite/scout_ci_config.yml` edit is needed.** The `security_solution` plugin is already registered in the `enabled` plugins list in that file. CI auto-discovers all `playwright.config.ts` files within registered plugins — only entries under `excluded_configs` are skipped. New namespace configs are picked up automatically.

**Then:** add the namespace to the source-scope table in `security-test-directories.md` (in this skill set) and the namespace table in `security-scout-best-practices-reviewer`.

> **Do not** create a namespace for a sub-component of an existing feature area — add those tests to the parent namespace (e.g., a new risk-score view → `entity_analytics`, not a new `risk_score` namespace).

---

## Scaffold shortcut

Use the general skill's scaffold with Security Solution defaults. Security Solution tests are organised into namespace sub-directories, so pass the correct `<namespace>` for the feature area being migrated (e.g. `timelines`, `entity_analytics`, `exceptions`, `flyout`, `reports`, `workflows`, `agent_builder`):

```bash
bash .agents/skills/cypress-to-scout-migration/scripts/scaffold_scout_spec.sh \
  --name <spec_name> --domain <domain_path> \
  --plugin-test-dir x-pack/solutions/security/plugins/security_solution/test/scout/<namespace>/ui \
  --type parallel --scout-package @kbn/scout-security
```


## Security Solution tags

Choose the narrowest deployment scope that preserves the original test's coverage:

```typescript
// Stateful and Serverless Complete
{ tag: [...tags.stateful.classic, ...tags.serverless.security.complete] }

// Stateful only
{ tag: tags.stateful.classic }

// Serverless Complete only
{ tag: tags.serverless.security.complete }
```

For a stateful UI test that needs the Security solution view, call `scoutSpace.setSolutionView('security')`; the deployment tag does not configure the space.

Available Security serverless tiers:
- `tags.serverless.security.complete`
- `tags.serverless.security.essentials`
- `tags.serverless.security.ease`
- `tags.serverless.security.all`

## Security Solution roles and auth

**Do not use `loginAsAdmin()` for tests.** Admin has full privileges and masks permission bugs. Always use the least-privileged role that the feature requires.

| Role | Method | Use |
|------|--------|-----|
| Platform engineer | `browserAuth.loginAsPlatformEngineer()` | Default for most tests — standard CRUD privileges |
| T1 analyst | `browserAuth.loginAsT1Analyst()` | Read-only analyst (RBAC testing) |
| Any security role | `browserAuth.loginAsSecurityRole('role_name')` | Generic — works for any role in `roles.yml` |
| Custom role | `browserAuth.loginWithCustomRole(roleDescriptor)` | Ad-hoc RBAC testing with inline descriptors |

All named convenience methods (`loginAsPlatformEngineer`, `loginAsT1Analyst`) delegate to `loginAsSecurityRole()`, which handles stateful vs serverless transparently. For stateful environments, roles are resolved from `SERVERLESS_ROLES_ROOT_PATH/security/roles.yml` via `samlAuth.setCustomRole()`.

## Security Solution API services

Available in `apiServices` fixture:

| Service | Methods |
|---------|---------|
| `detectionRule` | `createCustomQueryRule()`, `deleteAll()` |
| `detectionAlerts` | `deleteAll()` |
| `entityAnalytics` | `installEntityStoreV2()`, `deleteEntityStoreEngines()`, `getEntityStoreStatus()`, `waitForEntityStoreStatus()` |
| `cloudConnectorApi` | Cloud connector operations |
| `timeline` | `createTimeline()`, `createTimelineTemplate()`, `deleteAll()` |

If the API service you need doesn't exist, create one using the template (`assets/api_service_template.md`) and wire it into `@kbn/scout-security`:
1. Add to `kbn-scout-security/src/playwright/fixtures/worker/apis/`
2. Export from `kbn-scout-security/src/playwright/fixtures/worker/apis/index.ts`
3. Add to `SecurityApiServicesFixture` in `kbn-scout-security/src/playwright/fixtures/types.ts`
4. Wire into `parallel_run_fixtures.ts` and `single_thread_fixtures.ts`

## Data cleanup — Security-specific resources

In addition to the general cleanup audit, Security Solution tests commonly create:
- Detection rules and alerts
- Timelines and timeline templates
- Cases and case comments
- Risk Engine and Entity Store state
- Privileged User Monitoring configuration
- Asset Criticality assignments
- Exception lists and items
- Endpoint policies and fleet agents
- Response actions (the history index is deployment-wide; delete only the hosts and actions this test created)

Ensure ALL of these are cleaned in `afterAll`/`afterEach`.

### Response actions history

The actions log (`.logs-endpoint.actions-*`) is shared by every suite on the deployment. It is not isolated by Scout space.

- Do not assert a global row count. Other suites add rows, and the endpoint data generator sometimes adds extra manual actions. Scope the history page to the hosts this test created (`?hosts=<agent ids>`) and assert on those rows' content (for example, every visible row says "Triggered by rule").
- Seeded actions stay hidden in the worker space unless Fleet setup runs in that space. `indexHostsAndAlerts` creates the integration policy through `kbnClient`, whose active space is `default`, while parallel Scout UI runs in `scoutSpace`. Classic visibility matches `agent.policy.integrationPolicyId` to policies in the current space, so prefix that client's Kibana requests with `/s/<scoutSpace.id>` before indexing. That same loader copies the active space id into the agent policy `namespace`. The field is a Fleet data stream namespace, and hyphens are invalid, so a space id such as `test-space-2` returns 400 (`Namespace contains invalid characters`). Rewrite those invalid `namespace` values to `default` and keep the request on the worker space. Generated actions also set `originSpaceId` to `default`; that does not make them visible in the worker space.

## MKI pipeline specifics

| Aspect | Current State |
|--------|--------------|
| Periodic pipeline | Active for Cypress, managed by Security Engineering Productivity |
| Scout periodic pipeline | Active, managed by Appex QA ([pipeline](https://buildkite.com/elastic/appex-qa-serverless-kibana-scout-tests)) |
| Kibana QA quality gate | Active for Cypress; Scout version under development |

Scout now runs on MKI. Cypress tests with `@serverless` tags no longer need to be kept solely for MKI coverage — Scout can replace them.

## Review checklist (Security-specific additions)

After migration, run the general `scout-best-practices-reviewer` skill and then the additive `security-scout-best-practices-reviewer` skill against the new test. In addition to the general checklist, verify these Security Solution specifics:

- [ ] No `loginAsAdmin()` — uses least-privileged role (`loginAsPlatformEngineer`, `loginAsT1Analyst`, or `loginAsSecurityRole`)
- [ ] Imports from `@kbn/scout-security` (not `@kbn/scout`)
- [ ] `expect` imported from `@kbn/scout-security/ui` (not main entry)
- [ ] Static locators are `readonly` constructor properties; parameterized locators use named methods
- [ ] No EUI CSS class selectors (`.euiTableRow`, `.euiToolTipAnchor`) — use `getByRole()` or `data-test-subj`
- [ ] All Security-specific resources cleaned in `afterAll`/`afterEach`
- [ ] Response actions history assertions are scoped to hosts this test created — no global row counts — and Fleet setup used the worker space with data stream namespace `default` (not the hyphenated space id)
- [ ] Tags preserve the original test's deployment scope; stateful-only and serverless-only coverage remain valid when intentional

## Ownership notes

- **Timeline UI** lives in the `security_solution` plugin (`public/timelines/`), not the `timelines` plugin. The `timelines` plugin only contains server-side saved object definitions and APIs. Scout tests for timeline UI belong in `security_solution/test/scout/timelines/ui/`.
- **Timeline `deleteAll()`** must delete both timelines and templates — they share the same API but require separate fetch calls filtered by `timeline_type`.

## Skill improvement

After every migration, check for new learnings worth capturing. In addition to the general skill's Phase 4 checklist, suggest updates to this skill if:

- **New Security API service** — a new `apiServices` method was created (update the API services table)
- **New Security role convenience method** — a new `loginAs*` method was added (update the roles table)
- **Security-specific ownership insight** — learned which plugin owns UI vs API for a feature (update Ownership notes)
- **New cleanup requirement** — discovered a Security resource type that needs explicit cleanup (update Data cleanup section)
- **New review checklist item** — found a Security-specific pattern worth verifying during review

Prompt the user: _"During this migration I learned [X]. Want me to add it to the Security Solution skill so future migrations benefit?"_

## Common mistakes (Security-specific)

- Using `@kbn/scout` instead of `@kbn/scout-security` for Security Solution tests
- Using `loginAsAdmin()` — admin masks permission bugs; use `loginAsPlatformEngineer()` for CRUD or `loginAsT1Analyst()` for read-only
- Using `loginAsSecurityRole('t1_analyst')` instead of `loginAsT1Analyst()` — prefer named convenience methods for commonly used roles
- Not cleaning Security-specific resources (Risk Engine, Entity Store, detection rules)
- Asserting response actions history by global row count — the index is deployment-wide; scope to the hosts this test created
- Indexing endpoint hosts with the default-space `kbnClient` and then opening response actions history in the worker space — the rows stay hidden unless Fleet setup uses that space. Sending the Scout space id as the Fleet `namespace` fails policy creation, because ids such as `test-space-2` contain hyphens
- Following general Scout conventions over Security Solution conventions when they conflict
- Migrating a flaky/skipped test without running the flaky-test-doctor analysis first — you may port an app bug into Scout
- Ignoring Gate 4b risk patterns in Cypress tasks/screens — flakiness hides in shared helpers, not just the test file
- **Endpoint value suggestions**
  - If `POST /s/<space>/internal/api/endpoint/suggestions/<type>` returns `400 Failed to retrieve current space index patterns`, request the `endpointPolicy` worker fixture so the test space has an Elastic Defend integration. The [route handler](../../../server/endpoint/routes/suggestions/index.ts) uses the current space for `eventFilters` and `trustedDevices`, and for `trustedApps` and `endpointExceptions` when their respective feature flags are enabled.
  - If the request succeeds but Cloud returns no `process.name` suggestions, check that the `edr_artifacts` [global setup](../../../test/scout/edr_artifacts/ui/parallel_tests/global.setup.ts) called `seedEndpointFieldCapsDocs` and wrote a document with `process.name` under `logs-endpoint.events.*-default`.
  - The [combo box](../../../../../packages/kbn-securitysolution-autocomplete/src/field_value_match/index.tsx) includes its selected value even when the response is empty. Give the item a value different from the seed. Locally, assert that the seeded value appears. On Cloud, assert that at least one option differs from the item's own value.
