# Platform object-level security: connectors PoC (P0.2)

This branch is a proof of concept. It is not release evidence. Phase-1 tasks still own their coverage.

## 1. Summary

Connectors now have an owner and an ACL when `xpack.security.authz.ols.enabled: true`. The ACL is stored in
the root `acl` field of the Saved Object. Levels are cumulative: `none < view < use < edit < manage`.

What works end to end:

- **Create.** A connector is public by default (`general.access: edit`). The creator is the owner. A private
  connector is created in one request with `acl`. No interval exists in which it is public.
- **List and read.** The list, point reads, `bulkGet`, `resolve` and `find` apply the ACL. Elasticsearch filters
  `find`, so totals, aggregations and pages count only visible objects.
- **Execute.** HTTP execution, enqueue, task execution and connector auth paths check the `execute` operation,
  which needs the `use` level. An object the caller cannot view returns 404. A visible object with insufficient
  access returns 403.
- **Execution logs and KPIs.** Events of connectors the caller cannot view add nothing to rows, totals or
  aggregations. The event log query excludes their IDs, which a system read of the connector index returns.
- **Rules.** Every path that creates or keeps a rule API key checks that the key can use the rule's restricted
  connectors: create, update, bulk edit, bulk create, enable, bulk enable, clone, bulk update and update API key.
  When the check fails, only the keys created in that attempt are invalidated.
- **Workflows.** The connector list hides restricted connectors the caller cannot view. A connector name that
  matches more than one connector fails the same way for every caller when general access doesn't let everyone run
  one of them. An entry that only adds access doesn't count. A name that matches only a hidden connector reads as
  missing. A workflow bound to a service account runs its connector steps as that service account.
- **Edit and delete.** These need `edit`. Denied OAuth, token, rotation, update and delete requests change nothing.
- **Access management.** The generic API under `/internal/security/ols/{type}` reads, replaces,
  claims and transfers access, with optimistic concurrency. The owner manages access, and everyone who can view a
  connector sees who its owner is. A recovery administrator
  (wildcard privileges) can view, manage access and transfer, but cannot run or edit.
- **Import and export.** Export never includes `acl`. Import makes the importer the owner of new objects and keeps
  the destination ACL on overwrite.
- **Audit.** Denials, grant-based access, recovery and access changes are audited without titles.
- **UI.** The connector flyout has an Access tab built on the shared `@kbn/ols-ui` panel, and the
  create flyout has an Access section. The panel adds people only: service accounts get grants through the API, and
  the panel lists those grants and can remove them.
- **Hard disable.** With the setting off (the default), nothing changes for users, and stored ACLs are kept.

```mermaid
sequenceDiagram
  participant C as Caller
  participant R as SO repository
  participant S as Security extension
  participant A as OLS extension (Security)
  C->>R: get / bulkGet / update / delete
  R->>S: feature privileges (+ recovery action)
  S-->>R: 403 if feature privileges are missing
  R->>A: decide objects (view/use/edit)
  A-->>R: allowed, 403 (visible), or 404 (hidden)
  Note over R,A: Audit scope writes saved_object_* events for hidden objects as OLS failures
```

### Demo

1. Start the stack with OLS on:

   ```bash
   node scripts/scout start-server --arch stateful --domain classic --serverConfigSet ols_poc
   ```

2. Create two users with `actions: all` in the same space. Sign in as each one once, so they have profiles.
3. As user A, open **Stack Management > Connectors** and create a Server log connector. Open **Access**, select
   **Only people with access**, and save. User B no longer sees it.
4. As user A, add user B with **Can run** and save. User B sees the connector, can test it, but cannot edit it.
5. As `elastic`, open the connector. The Access tab shows the recovery banner. Transfer ownership to user B.
6. As user A, open the create flyout, expand **Access**, select **Only people with access**, and create.

## 2. D1 evidence

The PoC keeps the dedicated OLS extension slot (`ols`, PD4). It uses the per-call **audit scope** from main (X9a) in place of a
merge with the security extension.

| Criterion                           | Result                                                                                                                                                                                                                                      | Evidence                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Error ordering                      | Feature privileges are checked first, as today, so a missing feature privilege still gives 403. Then OLS gives 404 for hidden objects and 403 for visible objects with too little access.                                                   | `ols_enforcement.test.ts`, `connector_access.spec.ts`                                  |
| Audit ordering                      | Each repository call has its own audit scope (decide, then commit). Security and OLS hold their events in it until both have decided. A `saved_object_*` event about an object that OLS denied is written as a failure with the OLS reason, and one about an object the repository left out is dropped. | `audit_scope.test.ts`, `saved_objects_security_extension.audit_scope.test.ts`, `audit.spec.ts` "logs a read of a hidden object as an object-level failure" |
| Exclusion                           | A scoped client that excludes `acl` throws.                                                                                                                                                                                                 | `scoped_client_provider.test.ts`                                                       |
| No provider, or no RBAC             | Core uses a fail-closed extension: general access only, restricted objects hidden, access changes rejected.                                                                                                                                 | `fail_closed_ols_extension.test.ts`, `saved_objects/index.test.ts`                     |
| Setting off                         | The extension allows every object. Core keeps stored ACLs on writes. Initial access requests return 400.                                                                                                                                    | `ols_disabled.spec.ts`                                                      |
| Privilege requests, both extensions | Zero extra requests. Every request-scoped privilege check adds recovery for the OLS types it asks about, strips it from the result, and primes OLS (`createPrivilegeCheckRecovery`).                                                        | `check_privileges.test.ts`, `recovery.test.ts`                                         |
| Privilege requests, Actions client  | Zero extra requests. `ActionsAuthorization` gets recovery from the same privilege check without asking for it. General access needs no recovery check at all.                                                                               | `check_privileges.test.ts`                                                             |
| Principal lookups                   | At most one per request, and only for restricted objects. Sessions and Basic credentials use the profile ID. API keys read their own record (`with_profile_uid`). UIAM keys have no principal.                                              | `principal.test.ts`, `scoped_ols_service.test.ts`                                      |
| Read filter parity                  | The Elasticsearch filter and the evaluator agree on every fixture shape, also with `search.allow_expensive_queries: false`.                                                                                                                 | `acl_parity.test.ts` (real Elasticsearch, 7 tests)                                     |

**Recommendation:** keep the dedicated slot. The audit scope solves the ordering problem: the security extension
only holds its events in it and primes recovery. The fallback in `core.md#d1-fallback` is not needed.

Known cost: `resolve` decides visibility before the security extension runs, so it can cost a second privilege
request when recovery is not primed yet. A single Security-owned authorizer removes it.

## 3. Measurements

**Not measured.** PS0 (baseline) and PS18 (bench) were not done. No `ols_p02_poc_results/` files exist. The design
keeps general-access paths free of principal lookups, privilege requests and audit events. Only a bench proves the
cost.

## 4. Requirement coverage

Operation coverage, by the rows of the OLS validation plan:

| Surface                                          | Coverage                                                                                                        |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `get`, `bulkGet`, `resolve`, `bulkResolve`       | Enforced. `ols_enforcement.test.ts`; `connector_access.spec.ts`.                                                |
| `find`, PIT finder, `openPointInTimeForType`     | Read filter per type and space. `ols_enforcement.test.ts`, `acl_parity.test.ts`. PIT pages use the same filter. |
| Create with caller ID                            | Hidden occupied ID gives 404. `connector_access.spec.ts` "reports a hidden caller-selected ID as missing".      |
| Create, bulk create with initial ACL             | Atomic. `connector_create.spec.ts`; `ols_enforcement.test.ts`.                                                  |
| Overwrite, update, bulk update, upsert, counters | Enforced and ACL kept. Counters on registered types are rejected (gap below).                                   |
| Delete and bulk delete                           | `edit` needed; write bound to the authorized `seq_no`. `ols_enforcement.test.ts`; `connector_access.spec.ts`.   |
| Access change, claim, transfer                   | `access_api.spec.ts` (including concurrent claims and stale versions); `ols_enforcement.test.ts` "#changeAcl".  |
| Import/copy                                      | `import_export.spec.ts`. A hidden ID is a conflict without overwrite and missing with overwrite.                                        |
| Export by type or IDs                            | Hidden objects are skipped, also with SOM All. `import_export.spec.ts`.                                         |
| Reference collection and conflict checks         | `collectMultiNamespaceReferences` and `checkConflicts` mask hidden objects. `ols_enforcement.test.ts`.          |
| `updateObjectsSpaces`                            | Rejected for registered types.                                                                                  |
| Namespace deletion and reference cleanup         | System operations; unchanged. Not documented as a policy yet.                                                   |
| Raw Saved Objects `search`, `esql`               | Rejected for registered types. `ols_enforcement.test.ts`.                                                       |
| Internal repositories and decrypted reads        | Actions reads decrypted connectors only after an ACL check (`connector_access.ts`).                             |
| Mixed registered/unregistered types              | Only registered types are decided. `ols_enforcement.test.ts` "does not filter unregistered types".              |

Personas in the Scout API suites (all Basic-auth users): owner, `use` grantee, stranger, feature-read user, user
without Actions, SOM All user, recovery administrator, and an owner API key with read-only privileges. A Kibana
service account acts through a Workflow bound to it (`service_accounts.spec.ts`), and a UIAM API key acts on
serverless with local UIAM (`uiam_keys.spec.ts`).

Connector tests:

| Group         | Coverage                                                                                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Execution     | HTTP: `connector_access.spec.ts`. Enqueue: `create_execute_function.test.ts`. Task and missing-request paths: `action_executor.test.ts`. Service account: `service_accounts.spec.ts`. |
| Side effects  | `actions_client.test.ts` "object-level security"; `oauth_*.test.ts`.                                                                                                                  |
| Rules         | `validate_rule_key_connector_access.test.ts` and a permitted and a refused key per path in each method suite; `rule_keys.spec.ts`.                                                    |
| Logs and KPIs | `hidden_connectors.test.ts` (more than one page of hidden IDs, lookup failure, nothing hidden); `execution_logs.spec.ts`.                                                             |
| Workflows     | `resolve_connector_name.test.ts`, `workflow_connectors.test.ts`, `connector_executor.test.ts`; `service_accounts.spec.ts`.                                                            |
| Search copies | Out of scope (D3).                                                                                                                                                                    |
| UI            | `connector_access.spec.ts` (Scout UI, 9 tests); Jest tests for the panel, the editor and both flyouts.                                                                                |

Two choices in the rule paths need review:

- With OLS enabled, a rule's new key is granted or cloned with `refresh: 'wait_for'`, because its connector access is
  checked right away and the key's creator is found by searching the API key index. Bulk rule operations otherwise skip
  that refresh (kibana#290306), so with OLS a bulk operation waits for the refresh again.
- Bulk edit rebuilds a rule's references as the caller. A caller who cannot view a restricted connector on a rule
  cannot bulk edit that rule at all, whatever the key allows.

## 5. Defaults chosen for open decisions

| Decision   | Default                                                                                  | Effect                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| D3         | None. Agent Builder connector search is not changed.                                     | The search copy index still holds names of restricted connectors.                                             |
| D5         | No admin adoption. Any editor can claim an object without an ACL; recovery can transfer. | An administrator cannot pick an initial owner for an unowned object.                                          |
| D7         | Export strips `acl`. Import ignores `acl` in the file.                                   | Moving objects between deployments loses their access settings.                                               |
| A2 history | The current ACL decides.                                                                 | Records of deleted connectors stay visible. A reused ID follows the new connector's ACL. Both are unresolved. |

## 6. Gaps and follow-ups

- **PS0, PS18:** baseline and bench. Needed before reviewers choose the integration on cost.
- **PS10:** system callers without a request cannot run restricted connectors. They need a reviewed allowlist.
- **PS15:** the connector list still shows the delete action for connectors the caller cannot delete. Deleting
  fails with 403. The list needs per-connector permissions to hide it.
- **PS13:** Workflow validation lists connectors on every request. With many restricted connectors, this adds an
  ACL decision per request.
- **PS5:** counters on registered types are rejected, because counters have no preflight read.
- **PS4:** excluding the `ols` extension always throws. Guardrail G2 needs a reviewed allowlist of system uses.
- **PS8:** UIAM API keys act for the Cloud user who created them ([kibana#305051](https://github.com/elastic/kibana/pull/305051)), and UIAM service accounts can receive grants. A key that another key or an organization service account created gets general access only.
- **D2:** `acl` is a root field, so every read includes it. Its cost is part of the bench.
- **CI:** the Scout suites with object-level security enabled (`ols_poc`) and disabled run in CI. The `ols_poc`
  config set needs Apps DX review.
- **FTR:** the existing Actions and Alerting suites ran locally twice: with the setting off, as CI runs them, and
  with `xpack.security.authz.ols.enabled=true` added to each config. Connectors stay public by default, so
  existing behavior must not change in either mode.
  - Of the 34 API configs, 31 pass in both modes, and the connectors and rules UI configs pass in both modes (13 and
    48 tests).
  - `spaces_only/tests/alerting/group4` ("should list all registered rule types") fails the same way on the base
    commit.
  - `security_and_spaces/group2/tests/actions` has no `emailMaximumBodyLength`, so its email trimming tests fail.
    The parent `group2` config runs them and passes. `spaces_only_legacy` does not load its tests. Both are
    disabled in CI.
  - The telemetry test in `security_and_spaces/group2/tests/telemetry` is flaky on the base commit too.
  - With the setting on, the suites found one regression: `_execute` reported a missing connector as 404 before it
    checked feature privileges. A caller without privileges now gets 403 again, before any lookup result.
