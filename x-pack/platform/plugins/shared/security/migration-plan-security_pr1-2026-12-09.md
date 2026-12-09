# FTR to Scout Migration Plan

| Field | Value |
|-------|-------|
| Source | `x-pack/platform/test/api_integration/apis/es`, `x-pack/platform/test/functional/apps/security/cookie_login`, `x-pack/platform/test/api_integration/apis/features` (apps-dx#401, PR 1: Security, owner `@elastic/kibana-security`) |
| Target module root | `x-pack/platform/plugins/shared/security` (`es`, `cookie_login`) and `x-pack/platform/plugins/shared/features` (`features`, new Scout setup) |
| Generated | `2026-12-09` |
| Deployment targets | stateful (all three FTR configs are stateful-only today) |
| FTR config chain | `es/config.ts` > `api_integration/config.ts` (`getApiIntegrationConfig`) > `functional/config.base.ts`. `features/config.ts` has the same chain. `cookie_login/config.ts` > `functional/config.base.ts`. |

This is one combined plan for the three configs in PR 1 instead of one file per source directory. Section 1 onward uses a "Source" column or prefix where rows differ by config.

---

## 1. Test inventory

Sorted by estimated complexity (simple to complex).

| # | FTR file (relative to `x-pack/platform/test/`) | Type | Description | `it` count | Complexity | Decision | Justification |
|---|---|---|---|---|---|---|---|
| 1 | `api_integration/apis/es/post_privileges.ts` | test | Calls ES `putPrivileges` twice and `getPrivileges`, and asserts create/update semantics of application privileges | 1 | simple | API test | Pure Elasticsearch API contract, no browser and no Kibana route involved |
| 2 | `api_integration/apis/es/has_privileges.ts` | test | Creates an application privilege, role and native user in `before`, then calls ES `_has_privileges` as that user | 2 | medium | API test | Elasticsearch API contract that needs a second identity (`testuser`) and state reset between tests |
| 3 | `api_integration/apis/es/index.ts` | index | `describe('rbac es')`, loads the two files above, no shared hooks | - | - | split | Each `loadTestFile` target becomes its own spec, no shared setup to carry over |
| 4 | `api_integration/apis/es/config.ts` | config | `testFiles: [index]`, inherits `api_integration/config.ts` | - | - | drop (wiring) | Removed together with the manifest entry once Scout specs pass |
| 5 | `api_integration/apis/features/features/features.ts` | test | `GET /api/features` as a `base: all` user (200), as a `dashboard: all` only user (403), and as superuser (exact feature ID list) | 3 | medium | API test (split in 3 specs) | Backend response and route authorization, each with a distinct role |
| 6 | `api_integration/apis/features/index.ts`, `features/features/index.ts` | index | Two nested `describe` + `loadTestFile` levels, no hooks | - | - | split | Flattened into the two specs above |
| 7 | `api_integration/apis/features/config.ts` | config | `testFiles: [index]`, same chain as `es/config.ts` | - | - | drop (wiring) | Removed with the manifest entry |
| 8 | `functional/apps/security/cookie_login/force_logout.ts` | test | Logs in through the FTR cookie-login path, reads the `sid` cookie, asserts `/internal/security/me` is 200, calls the FTR `security.forceLogout()` helper, asserts the same cookie is now 401 | 1 | medium | API test (downgrade from UI) | See "Downgrades" below. The assertion is server-side session invalidation, and the UI part exercises an FTR helper |
| 9 | `functional/apps/security/cookie_login/index.ts` | index | `describe('security cookie login')`, one `loadTestFile` | - | - | split | Single target, no shared hooks |
| 10 | `functional/apps/security/cookie_login/config.ts` | config | Sets `security.cookieLogin: true` on top of `functional/config.base.ts` | - | - | drop (wiring) | `cookieLogin` already defaults to `true` (`kbn-test/.../config/schema.ts:384`) and is an FTR-only switch with no Scout equivalent |

### Proposed file splits

- `features/features/features.ts` (3 `it` blocks with distinct roles), split into:
  - `features_global_all.spec.ts` (global-all 200, custom role)
  - `features_dashboard_only.spec.ts` (dashboard-only 403, custom role)
  - `features_list.spec.ts` (full feature ID list, admin credentials, local-only tags)
- `es/` becomes two specs, mirroring the two FTR files:
  - `es_has_privileges.spec.ts` (2 tests)
  - `es_put_privileges.spec.ts` (1 test)

### Downgrades

- `force_logout.ts` (UI to API). The test logs in by injecting a cookie, then calls `security.forceLogout()`. Its cookie-login branch invalidates the session through `GET /api/security/logout` (`functional/page_objects/security_page.ts:344-390`). The assertion checks server-side rejection of the saved cookie. A Scout API spec can exercise that product behavior directly.

### Tests to drop

- None dropped outright. The Scout spec covers the original test's 200-before-logout and 401-after-logout assertions. The FTR `forceLogout()` helper remains available to other FTR suites.

### Tests to defer

- None.

### Scenario parity map

| FTR file | FTR `it()` title | Behavior and assertions | Scout destination | Disposition | Rationale |
|---|---|---|---|---|---|
| `es/has_privileges.ts:104` | `should return true when user has the requested privilege` | `before` creates application privilege `has_privileges_test:read`, role `hp_read_user`, user `testuser`. `_has_privileges` as `testuser` for `read` returns `has_all_requested: true` and the exact body | `security/test/scout/api/tests/es_has_privileges.spec.ts` → `apiTest('returns true when the user has the requested privilege')` | API test | Same assertion, setup moves to `beforeAll` with `afterAll` teardown |
| `es/has_privileges.ts:122` | `should return true when user has a newly created privilege` | Asserts `action:a_new_privilege` is `false`, adds it to the `read` privilege via `putPrivileges`, asserts it is now `true` | same spec → `apiTest('returns true after the privilege is created')` | API test | Mutates the `read` privilege, so the privilege definition is re-put in `beforeEach` to keep the first assertion valid on retries and reruns |
| `es/post_privileges.ts:13` | `should allow privileges to be updated` | Creates `foo:all` and `foo:read` (`created: true`), updates `read` and adds `other` (`other.created: true`, `read.created: false`), `getPrivileges` shows `all` kept, `read` actions replaced, `other` present | `security/test/scout/api/tests/es_put_privileges.spec.ts` → `apiTest('allows privileges to be updated')` | API test | Preserve all create/update assertions; use a unique application name for each run and delete its exact privileges in teardown |
| `features/features/features.ts:20` | `with the "global all" privilege` / `should return a 200` | Custom role `base: ['all']` on `spaces: ['*']`, user with that role, `GET /api/features` returns 200 | `features/test/scout/api/tests/features_global_all.spec.ts` → `apiTest('returns 200 with the global all privilege')` | API test | Permission-scoped behavior, custom role kept |
| `features/features/features.ts:53` | `without the "global all" privilege` / `should return a 403` | Custom role `feature: { dashboard: ['all'] }` on `spaces: ['*']`, `GET /api/features` returns 403 | `features/test/scout/api/tests/features_dashboard_only.spec.ts` → `apiTest('returns 403 without the global all privilege')` | API test | Permission-scoped behavior, custom role kept |
| `features/features/features.ts:89` | `with trial license` / `should return a full feature set` | Superuser `GET /api/features` returns an array whose sorted IDs equal a hardcoded list of 69 IDs | `features/test/scout/api/tests/features_list.spec.ts` → `apiTest('returns the full feature set')` | API test | Preserve the exact-list assertion; Scout's default server enables `profiling`, so its expected list has that additional ID |
| `cookie_login/force_logout.ts:52` | `invalidates the cookie-login session on the server` | Login, read `sid`, `/internal/security/me` 200, `forceLogout()`, same `sid` returns 401 | `security/test/scout/api/tests/logout_invalidates_session.spec.ts` → `apiTest('rejects a session cookie after logout')` | API test (downgraded) | Basic login via `/internal/security/login`, `GET /api/security/logout` with the cookie, `/internal/security/me` returns 401 with the saved cookie |

---

## 2. Test type routing

### UI tests

None. The only UI-typed config (`cookie_login`) is downgraded, see "Downgrades".

### API tests

| FTR file | Proposed spec path | Why API not UI |
|---|---|---|
| `es/has_privileges.ts` | `x-pack/platform/plugins/shared/security/test/scout/api/tests/es_has_privileges.spec.ts` | Elasticsearch REST contract |
| `es/post_privileges.ts` | `x-pack/platform/plugins/shared/security/test/scout/api/tests/es_put_privileges.spec.ts` | Elasticsearch REST contract |
| `features/features/features.ts` (global-all test) | `x-pack/platform/plugins/shared/features/test/scout/api/tests/features_global_all.spec.ts` | Route authorization, status code only |
| `features/features/features.ts` (dashboard-only test) | `x-pack/platform/plugins/shared/features/test/scout/api/tests/features_dashboard_only.spec.ts` | Route authorization, status code only |
| `features/features/features.ts` (list test) | `x-pack/platform/plugins/shared/features/test/scout/api/tests/features_list.spec.ts` | Response body assertion |
| `cookie_login/force_logout.ts` | `x-pack/platform/plugins/shared/security/test/scout/api/tests/logout_invalidates_session.spec.ts` | Server-side session invalidation; the FTR browser interaction only creates and reads the cookie |

### Unit tests (RTL/Jest)

None.

---

## 3. Parallelism plan

### Parallel-safe

None. All specs go under `api/tests/` (sequential), which is the default for API specs.

### Must be sequential

| Proposed spec | Why sequential |
|---|---|
| `es_has_privileges.spec.ts` | Creates cluster-global ES state (application privilege, role, native user); give resources unique names and delete them in teardown |
| `es_put_privileges.spec.ts` | Writes and reads cluster-global application privileges; give the application a unique name and delete its privileges in teardown |
| `features_global_all.spec.ts` | Creates an API key with a custom Kibana role |
| `features_dashboard_only.spec.ts` | Creates an API key with a custom Kibana role |
| `features_list.spec.ts` | Read-only, but kept in the same config, so it runs sequentially |
| `logout_invalidates_session.spec.ts` | Creates a native user and sessions in the shared session index. Sits next to the existing sequential `session_cookie.spec.ts` and `session_id.spec.ts` |

---

## 4. Test data and setup

### Archives inventory

None. No es_archiver or kbn_archiver data in any of the three suites.

### UI settings mutations

None.

### Shared constants to extract

None. `has_privileges_test` and `foo` are each used within one file. The session-login and header helpers already exist in `security/test/scout_session_management/helpers.ts` (`loginWithBasic`, `SESSION_API_HEADERS`, `putNativeUser`, `deleteNativeUser`) and `session_cookie.spec.ts` already imports them by relative path, so `logout_invalidates_session.spec.ts` reuses them.

### Fresh server required

None. All state is created and removed by the tests themselves.

---

## 5. Auth and roles

### Role inventory

| Role name | Source | Privileges (summary) | Used by (files) | Scout role target | Notes |
|---|---|---|---|---|---|
| `superuser` / `elastic` (implicit via `supertest`, `es`) | `api_integration/config.ts`, `config.base.ts` | Everything | `post_privileges.ts`, `has_privileges.ts` (setup), `features.ts` (list test), `force_logout.ts` (login) | `esClient` for ES setup; `requestAuth.getApiKeyForAdmin()` for the full feature list | Admin preserves the original request's privilege context and has access to `read_features` |
| `hp_read_user` / `testuser` | `has_privileges.ts:63-82` | No cluster or index privileges, application privilege `has_privileges_test:read` on `*` | 1 file | Keep custom (native user created through `esClient`), use unique names | The test authenticates as this user against ES, no built-in role expresses it |
| `global_all` | `features.ts:25-39` | `kibana: [{ base: ['all'], spaces: ['*'] }]` | 1 file | Custom role (`requestAuth.getApiKeyForCustomRole`) | Validates a permission boundary |
| `dashboard_all` | `features.ts:58-73` | `kibana: [{ feature: { dashboard: ['all'] }, spaces: ['*'] }]` | 1 file | Custom role (`requestAuth.getApiKeyForCustomRole`) | Validates the 403 side of the same boundary |
| native user `session_logout_test_user` (new) | replaces the `cookieLogin` test user | `kibana_admin` | 1 file | Native user via `putNativeUser`, same pattern as `session_cookie.spec.ts` | Avoids logging out the shared admin session |

### Over-privileged tests

| File | What it actually exercises | Suggested minimum privilege |
|---|---|---|
| `features.ts` list test | `GET /api/features` | Route requires `read_features` (`features/server/routes/index.ts:26`). Keep admin for parity with FTR; a narrower role would be a separate authz change |

### Roles deserving shared helpers

None (no role is used in 3 or more files).

### Special auth patterns

- `esSupertestWithoutAuth` with `.auth('testuser', 'testpassword')` (`has_privileges.ts:88-91`): direct Basic auth against Elasticsearch as a different user than the test runner. Create a separate authenticated ES client for the test user and close it during teardown. The Scout `esClient` remains the admin setup client.
- `supertestWithoutAuth` + `.auth(username, password)` against Kibana (`features.ts`): maps to API-key auth with a custom role in Scout.
- Cookie-based session reuse (`force_logout.ts:60-65`): maps to `loginWithBasic` + `Cookie` header.

---

## 6. Reusability audit

### FTR services and page objects in use

| FTR name | What it does | Used by (files) | Scout equivalent exists? | Hidden assertions? | Recommended scope |
|---|---|---|---|---|---|
| `getService('es')` | ES client | `has_privileges.ts`, `post_privileges.ts` | yes (`esClient` fixture) | no | use existing |
| `getService('esSupertestWithoutAuth')` | Supertest against ES without auth | `has_privileges.ts` | no direct equivalent | no | spec-local second ES client with test-user credentials |
| `getService('supertest')`, `getService('supertestWithoutAuth')` | Kibana HTTP client with or without the default auth | `features.ts`, `force_logout.ts` | yes (`apiClient` + `requestAuth` / helpers) | no (`.expect(status)` inline) | use existing |
| `getService('security')` (`role.create`, `user.create`, `delete`) | Role and user CRUD | `features.ts` | yes (`requestAuth.getApiKeyForCustomRole`) | no | use existing |
| `getPageObjects(['security'])` (`login`, `forceLogout`) | Login and logout through FTR cookie login | `force_logout.ts` | no (and not needed after the downgrade) | `forceLogout` waits on the login form | not ported |
| `getService('browser')` (`getCookies`) | Browser cookie jar | `force_logout.ts` | not needed (API test) | no | not ported |

### EUI components interacted with directly

None.

### Brittle locator strategies

None.

### Page objects with hidden assertions

- `SecurityPage.forceLogout()` waits for the login form with retries (`security_page.ts:344-420`). It is not ported.

---

## 7. Server configuration

### FTR server args (full chain)

| Arg | Source config | Scout default covers it? |
|---|---|---|
| `--xpack.security.session.idleTimeout=3600000`, `--telemetry.optIn=true`, `--xpack.fleet.agents.pollingRequestTimeout=5000`, `--xpack.ruleRegistry.write.*`, `--monitoring_collection.opentelemetry.metrics.prometheus.enabled=true` | `api_integration/config.ts` (used by `es` and `features`) | yes, copied in `default/stateful/base.config.ts` under the `api_integration/config.ts` comment |
| `--xpack.security.encryptionKey`, `--xpack.encryptedSavedObjects.encryptionKey`, `--savedObjects.*`, `--status.allowAnonymous`, `--server.uuid`, Fleet and maps args | `functional/config.base.ts` | yes, copied in the same file under the `functional/config.base.ts` comment |
| `security.cookieLogin: true` | `cookie_login/config.ts:18` | not a server arg. It only switches FTR login behavior and is irrelevant for Scout |

### ES server args

| Arg | Source config | Notes |
|---|---|---|
| `path.repo=/tmp/`, `node.attr.name=apiIntegrationTestNode`, `xpack.security.authc.api_key.enabled=true`, license `trial` | `functional/config.base.ts`, `api_integration/config.ts` | All present in Scout's default `esTestCluster` |

### Custom server config needed?

No. All three suites run on Scout's default stateful classic config set, consistent with the issue statement.

---

## 8. Deployment targets

| Proposed spec | Where it should run | Reasoning |
|---|---|---|
| `es_has_privileges.spec.ts` | `tags.stateful.classic` | FTR runs stateful only; preserve its deployment coverage |
| `es_put_privileges.spec.ts` | `tags.stateful.classic` | Same reasoning |
| `features_global_all.spec.ts` | `tags.stateful.classic` | Same as FTR. Serverless coverage of `/api/features` exists in `platform_security/authorization.ts` (different assertions) |
| `features_dashboard_only.spec.ts` | `tags.stateful.classic` | Same as FTR |
| `features_list.spec.ts` | local stateful classic only (`getPlaywrightTagsFor('stateful', 'classic', 'local')`) | The exact list depends on which plugins and flags the deployment ships, so it cannot match an Elastic Cloud deployment. `builtin_roles_kibana_access.spec.ts` uses the same tag for the same reason |
| `logout_invalidates_session.spec.ts` | `tags.stateful.classic` | Uses the `cloud-basic` provider name like `session_cookie.spec.ts`, which already runs as `@cloud-stateful-classic` |

### Stateful/serverless mirror FTR files

None found after searching by basename (`has_privileges.ts`, `post_privileges.ts`, `features.ts`, `force_logout.ts`), by test titles (`should return a full feature set`, `should allow privileges to be updated`, `invalidates the cookie-login session on the server`), and by `loadTestFile` references under `x-pack/platform/test/serverless/**` and `x-pack/solutions/*/test/**`. Related but different suites that are not mirrors and stay untouched:

- `x-pack/platform/test/serverless/api_integration/test_suites/platform_security/authorization.ts` and the security-solution copy call `/api/features` to check dashboard and discover sub-feature privileges.
- `x-pack/platform/test/security_api_integration/tests/token/logout.ts:68` has a replay-after-logout test for the token provider.

### Coverage gaps

- `basic_login.ts:258-276` checks cookie clearing and redirect. The migrated `force_logout.ts` check covers replay of the old cookie and keeps that distinct assertion.

### Cloud portability issues

| File | Line | Issue |
|---|---|---|
| `features.ts` | 95-167 | Exact match on 69 feature IDs is deployment-specific, so local-only tags |
| `has_privileges.ts` | 76-82, 88-91 | Hardcoded `testuser` / `testpassword` created in a shared cluster. Acceptable with cleanup |

### Placement

Specs live in the Kibana plugin that owns the code under test.

| Config | Code under test | Scout module |
|---|---|---|
| `es` | Elasticsearch application-privilege APIs, used by Kibana's security authorization (`@kbn/security-plugin`) | `x-pack/platform/plugins/shared/security` |
| `cookie_login` | Security plugin session and logout routes | `x-pack/platform/plugins/shared/security` |
| `features` | `GET /api/features` route and feature registry (`@kbn/features-plugin`) | `x-pack/platform/plugins/shared/features` |


---

## 9. FTR test smells

| Smell | File | Lines | Description | Context |
|---|---|---|---|---|
| Missing cleanup | `has_privileges.ts` | 47-83 | Application privilege `has_privileges_test`, role `hp_read_user` and user `testuser` are never deleted | Give new Scout resources unique names and delete each by name in `afterAll` |
| Missing cleanup | `post_privileges.ts` | 13-97 | Application `foo` privileges stay behind | A unique application name per run preserves `created: true` across reruns; delete its privileges in `afterAll` |
| Order-dependent state | `has_privileges.ts` | 104-171 | Second `it` mutates the `read` privilege the first `it` reads, and its first assertion (`false`) only holds before the mutation | Re-put the base privilege in `beforeEach` |
| Hardcoded credentials | `has_privileges.ts` | 76-82 | `testuser` / `testpassword` | Give the Scout user and password unique values per run |
| try/finally cleanup (fine) | `features.ts` | 24-49, 57-84 | Role and user are created and deleted per test | Replace by API-key custom roles, which the fixture cleans up |
| Over-privileged | `features.ts` | 90 | List test runs as the default superuser | Candidate for a narrower credential, see section 5 |
| Large hardcoded list | `features.ts` | 95-167 | 69 IDs must be edited by whoever adds or removes a feature | Keep as-is for parity. A narrower assertion is a separate decision |
| FTR helper under test | `force_logout.ts` | 46-70 | Asserts behavior of `security.forceLogout()` | Drives the UI to API downgrade |
| Redundant config | `cookie_login/config.ts` | 18 | `cookieLogin: true` is the schema default | Nothing to port |

---

## 10. Migration batches

### Batch 1: Quick wins (security plugin, existing Scout setup)

| # | Proposed spec | From FTR file | Complexity | Notes |
|---|---|---|---|---|
| 1 | `es_put_privileges.spec.ts` | `es/post_privileges.ts` | simple | `esClient` only, add cleanup |
| 2 | `es_has_privileges.spec.ts` | `es/has_privileges.ts` | medium | Needs a second ES client authenticated as the test user |
| 3 | `logout_invalidates_session.spec.ts` | `cookie_login/force_logout.ts` | medium | Reuses `scout_session_management/helpers.ts` |

- **Human involvement**: `autopilot` (API test covers the original session invalidation assertions)
- **Dependencies**: none, `security/test/scout/api/` already has `playwright.config.ts`
- **Blockers**: none

### Batch 2: New Scout setup (features plugin)

| # | Proposed spec | From FTR file | Complexity | Notes |
|---|---|---|---|---|
| 4 | `features_global_all.spec.ts` | `features/features/features.ts` | simple | Custom global-all role, 200 assertion |
| 5 | `features_dashboard_only.spec.ts` | `features/features/features.ts` | simple | Custom dashboard-only role, 403 assertion |
| 6 | `features_list.spec.ts` | `features/features/features.ts` | simple | Exact list, local-only tags |

- **Human involvement**: `autopilot`
- **Dependencies**: `node scripts/scout generate --path x-pack/platform/plugins/shared/features --type api` creates the API config and registers the plugin in `.buildkite/scout_ci_config.yml`. Add a dedicated `test/scout/api/tsconfig.json` with `@kbn/scout`, bootstrap, typecheck that project, and regenerate the features plugin's `moon.yml` so it discovers Scout tests.
- **Blockers**: none

### Wiring cleanup (after Scout specs pass)

- Remove `x-pack/platform/test/functional/apps/security/cookie_login/config.ts` (`.buildkite/ftr-manifests/ftr_platform_stateful_configs.yml:233`), `x-pack/platform/test/api_integration/apis/features/config.ts` (`:323`) and `x-pack/platform/test/api_integration/apis/es/config.ts` (`:324`) from the manifest and delete the three FTR directories.
- Keep `esSupertestWithoutAuth`, `security_page.ts` and `forceLogout()` (still used by other FTR suites).
- Check `.github/CODEOWNERS` entries `/x-pack/platform/test/api_integration/apis/es` and `/apis/features` (lines 2511-2512) and drop them with the directories.
- Do not run `update-test-config-manifests`, CI refreshes the `.meta` files.

---

## 11. Effort summary

| Metric | Value |
|--------|-------|
| Total FTR test files analyzed | 4 test files (`has_privileges.ts`, `post_privileges.ts`, `features.ts`, `force_logout.ts`), 3 configs, 4 index files |
| > UI tests | 0 |
| > API tests | 4 files, 6 Scout specs, 7 tests |
| > Unit tests (RTL/Jest) | 0 |
| > Dropped | 0 tests (3 FTR configs and 4 index files removed as wiring) |
| > Deferred | 0 |
| New page objects needed | 0 |
| New API services needed | 0 |
| `data-test-subj` additions to source code | 0 |
| Custom server config sets | 0 new / 0 reuse |
| New Scout module setup | 1 (`features` plugin, API only) |
| Migration batches | 2 |

### Risks and open questions

- The `features` specs belong to `@kbn/features-plugin`, whose `kibana.jsonc` owner is `@elastic/kibana-core`. The FTR directory has a security CODEOWNERS entry. Review ownership will follow the destination plugin.
- The 69 FTR feature IDs can change as plugins register features. Scout's default server enables `profiling`, so its expected list has 70 IDs. The initial run found exactly this one additional ID.
- The two `GET /api/features` authorization tests used Basic-auth users in FTR. Scout's API-key custom roles exercise the same route privilege check; run both status assertions against the default servers before removing the FTR suite.
