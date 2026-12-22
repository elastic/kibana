# @kbn/api-contracts

Detects breaking changes across Kibana's public REST API surface (including APIs in technical preview), by comparing OpenAPI specs between the PR branch and the base branch using [oasdiff](https://github.com/oasdiff/oasdiff).

## Overview

This package runs in CI on every PR. It compares the current branch's OAS files against the base branch (e.g. `main`) to detect breaking API changes across the whole surface and classifies each by stability tier. Breaking changes in **stable** and **tech_preview** APIs gate the check (fail it); **experimental** breaking changes are reported for visibility only and won't fail the check.

**Flow:**

```
git show base OAS → normalize object unions → oasdiff breaking → parse → apply allowlist → classify by tier → report → notify
```

The check is a hard gate: a BC detected in stable/tech_preview fails the check (non-zero exit), and the failed API Contracts step blocks merge. Adding `soft_fail` to `.buildkite/pipeline-utils/step-library/steps/api_contracts.ts` would turn it back into a soft gate.

**Key components:**

1. **`src/diff/`** - Breaking change detection via oasdiff

   - `run_oasdiff.ts` - Shells out to `oasdiff breaking` with two OAS files
   - `parse_oasdiff.ts` - Converts oasdiff JSON output to `BreakingChange[]`
   - `breaking_rules.ts` - Allowlist filtering

2. **`src/stability/`** - Stability-tier classification

   - `parse_x_state.ts` - Parses an OpenAPI `x-state` string into a tier (and optional `since`), tolerant of the casing/spacing variance found in hand-written specs
   - `resolve_tier.ts` - Resolves the tier of a breaking change from the base spec
   - `tiers.ts` - Defines the gating tiers and pins the tier set to the platform route contract (`getXState`) via a compile-time guard

3. **`src/report/`** - Error formatting and user guidance

   - `format_failure.ts` - Generates the tier-grouped CI-log summary (gating tiers first, then an informational experimental section)
   - `release_note.json` - Release note, `## Impact` and `## Action` wording shared by the CI log and the PR comment
   - `write_impact_report.ts` - Writes the JSON impact report consumed by the PR notifier
   - `links.ts` - Documentation links

4. **`src/allowlist/`** - Escape hatch for approved breaking changes

   - `load_allowlist.ts` - Loads and validates `allowlist.json`

5. **`src/input/`** - OAS file loading (exported as public API)

   - `load_oas.ts` - Reads and validates OpenAPI spec YAML files

6. **`scripts/`** - CLI entry point
   - `check_contracts.ts` - Orchestrates the full pipeline

## Breaking Change Rules

oasdiff detects these as breaking:

| Change Type                   | oasdiff ID(s)                                                                 | Example                                                                                                |
| ----------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **Path removed**              | `api-path-removed-without-deprecation`                                        | `DELETE /api/spaces/space` removed entirely                                                            |
| **Method removed**            | `api-removed-without-deprecation`, `api-removed-before-sunset`                | `POST` removed from `/api/fleet/agents`                                                                |
| **Request property removed**  | `request-property-removed` ⚠️                                                 | Request body field `name` removed                                                                      |
| **Parameter removed**         | `request-parameter-removed` ⚠️                                                | Query param `filter` removed from `GET /api/agents`                                                    |
| **Response property removed** | `response-required-property-removed`, `response-optional-property-removed` ⚠️ | Response field `id` removed from `200` response                                                        |
| **Required property added**   | `new-required-request-property`                                               | New required `email` field on request body                                                             |
| **Optional made required**    | `request-parameter-became-required`                                           | `filter` query param becomes required                                                                  |
| **Type changed**              | `response-property-type-changed`                                              | `id` changed from string to number                                                                     |
| **Request body tightened**    | `request-body-additional-properties-narrowed`, `request-property-additional-properties-narrowed` | Request body schema gains `additionalProperties: false` (clients sending unknown keys now receive 400) |

⚠️ oasdiff classifies these as warnings, but they are treated as breaking here because clients depend on these fields: removing a request field, request parameter, or optional response property breaks any consumer that sends or reads it.

### Rule policy

oasdiff decides what changed. `src/diff/rule_policy.ts` decides what that means for Kibana, so the call is declared once instead of being re-argued per PR. Every entry carries a reason. A report-only reason is rendered with the change in the CI log and the PR comment. The reasons for blocking rules are in the table below.

Dispositions:

- **`blocking`** — a warning-level oasdiff rule treated as a breaking change. These are the ⚠️ rows above.
- **`report_only`** — stays in the report and does not gate the check, whatever level oasdiff assigned. A warning listed here is kept instead of dropped. An error listed here does not gate.
- **`ignore`** — dropped entirely, whatever level oasdiff assigned. It does not gate and does not appear in the report or the PR comment. Use it for a rule that is never a change worth a reviewer's attention. No rule uses it today; prefer `report_only` unless the change should not be visible at all.

Rules that are not in the table keep oasdiff's own level: error gates, warning is dropped.

| oasdiff ID                           | Disposition   | Why                                                                                                                               |
| ------------------------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `request-property-removed`           | `blocking`    | Removing a request property breaks any client that sends it                                                                       |
| `request-parameter-removed`          | `blocking`    | Removing a request parameter breaks any client that sends it                                                                      |
| `response-optional-property-removed` | `blocking`    | Removing an optional response property breaks any client that reads it                                                            |
| `response-optional-property-added`    | `report_only` | New optional response fields are additive, including on closed objects                                                           |
| `response-required-property-added`    | `report_only` | Same, for new required response fields (not changes to existing fields)                                                          |
| `response-property-any-of-added`     | `report_only` | Adding a response property `anyOf` variant is additive                                                                            |
| `response-body-any-of-added`         | `report_only` | Same, for the response body `anyOf`                                                                                               |
| `response-property-one-of-added`     | `report_only` | Adding a variant to a response `oneOf` is additive; clients keep receiving what they handle                                       |
| `response-body-one-of-added`         | `report_only` | Same, for the response body `oneOf`                                                                                               |
| `response-property-enum-value-added` | `report_only` | Adding a response enum value is additive. oasdiff 1.15.1 warns; later versions error. Either way it is reported and does not gate |

Before the diff, the checker wraps a plain object in a single-variant union in the temporary base spec when the revision uses an object `anyOf` or `oneOf`. It keeps the original schema intact: oasdiff matches branches, ignores documentation-only edits and checks for incompatible changes. For `oneOf`, normalization requires pairwise disjoint alternatives (a required key forbidden by the other object). When inline object alternatives cannot be proven disjoint, `kbn:request-one-of-possible-overlap` flags affected request bodies because matching multiple alternatives invalidates a request. Other shapes go directly to oasdiff.

The request side stays strict. A new variant a client may have to send is not the same as a new variant it may receive, so request-side rules are not demoted.

Whether generated clients tolerate a new response variant is a consumer concern. Reporting a change here does not make a client that validates response unions strictly accept it, and that follow-up sits with the consumer, not this table.

Report-only changes still reach the PR comment in a non-blocking section, so the owning team can decide whether a release note is warranted. Suppressing a change entirely is the [allowlist](#allowlist)'s job, not this table's: the allowlist is per change, this table is per rule.

## Allowlist

For approved breaking changes, add entries to `allowlist.json`. **Always prefer the granular form below** — it scopes suppression to one specific breaking change instead of muting everything on the endpoint.

### Granular form (recommended)

Use `oasdiffId` to suppress only the changes for one rule, plus `source` for `kbn:` rules. These fields are AND'd with `path` and `method`: the entry only matches changes for which all of them agree.

- `oasdiffId` — matches the oasdiff rule ID (e.g. `request-property-removed`, `kbn:request-one-of-possible-overlap`). See the [Breaking Change Rules](#breaking-change-rules) table for known IDs.
- `source` — `kbn:` rules only. Matches the JSON pointer the rule reports (e.g. `/components/schemas/Data_views_create_data_view_request_object`). For its own rules, oasdiff reports the path of the spec file it read, which differs per CI run, so the check ignores it and rejects allowlist entries that set it.

```json
{
  "path": "/api/fleet/outputs",
  "method": "post",
  "reason": "Approved removal of deprecated 'name' field from request body",
  "approvedBy": "@elastic/fleet",
  "oasdiffId": "request-property-removed"
}
```

Example targeting the request union overlap rule, scoped to one schema:

```json
{
  "path": "/api/data_views/data_view",
  "method": "post",
  "reason": "Disjoint alternatives verified by the owning team",
  "approvedBy": "@elastic/kibana-discover",
  "oasdiffId": "kbn:request-one-of-possible-overlap",
  "source": "/components/schemas/Data_views_create_data_view_request_object"
}
```

**Required fields:** `path`, `method`, `reason`, `approvedBy`, and `oasdiffId` for granular suppression. `source` is optional and only valid with a `kbn:` rule.
**Optional fields:** `prUrl`, `expiresAt`.

### Coarse form (⚠️ avoid unless absolutely necessary — this masks all future breaking changes on the endpoint)

Omitting `oasdiffId` and `source` makes the entry suppress **every** breaking change for that `(path, method)`. This is dangerous: a coarse entry approved today silently swallows any unrelated tightening, removal, or type change that lands on the same endpoint in the future. Reach for it only when several distinct, approved changes ship together and a single granular entry per change is impractical.

```json
{
  "entries": [
    {
      "path": "/api/saved_objects/{type}/{id}",
      "method": "delete",
      "reason": "Intentional removal as part of saved objects migration",
      "approvedBy": "elastic/kibana-core",
      "prUrl": "https://github.com/elastic/kibana/pull/12345",
      "expiresAt": "2026-12-31"
    }
  ]
}
```

## Stability tiers

The tier of a breaking change is resolved from the affected operation's `x-state` in the **base** spec (the API as it existed before the change), defaulting to `stable` when no `x-state` is declared — the most conservative choice, since an unknown state can only resolve up to `stable` and never silently into experimental.

- **stable** / **tech_preview** — gate the check. A breaking change here fails the check.
- **experimental** — reported for visibility only. Experimental APIs are allowed to introduce breaking changes, so these never fail the check.

Tier and rule policy are independent. A stable-tier change still doesn't gate when its oasdiff rule is `report_only` (see [Rule policy](#rule-policy)).

### CI notifications

CI posts (or updates) a PR comment whenever there is anything to report, **regardless of whether the check fails** (the check can exit 0 with nothing gating, e.g. when every gating break is allowlisted, only experimental changes were found, or only report-only rules matched). The comment groups gating changes by stability tier. Allowlisted stable and Technical Preview changes, experimental changes, and report-only rules each appear in their own non-blocking section. Allowlisted experimental and report-only changes are left out. When there is nothing to report, no new comment is posted. If an earlier comment exists, it's updated to say the latest run found nothing to report. If either check was skipped or didn't finish, the earlier comment is left as it was.

When the change list would make the comment too long for GitHub, the comment still carries what the author has to act on: release note guidance when a breaking change ships, and the note that nothing blocks merge when it does not. Rows that do not fit are left out, with a count of how many. The full list stays in the CI log.

### Release note suggestions

Gating changes (stable and Technical Preview) get release note guidance in the PR comment and the CI log. The "If intentional" step of "What to do" asks the author to add an allowlist entry, the `release_note:breaking` label (in place of any other `release_note:*` label), and release note text in the PR description. The "Release note" section after it asks for a `## Release note` section in the PR description, plus `## Impact` and `## Action` sections for a breaking change: who and what the change affects, and the steps or workarounds API users need to adapt. Per the [release notes guidelines](https://www.elastic.co/docs/extend/kibana/contributing/workflow/how-we-use-github#release-notes), the release notes script publishes that text as the change's entry in the Breaking changes section, so it should tell API users what changed, how it affects them, and what they need to do. This check doesn't write release notes itself.

Allowlisting a stable or Technical Preview change stops it from failing the check, but it still ships as a breaking change. So once its allowlist entry is added, the change moves to an "Approved" section and the label and release note guidance stay, even when nothing else gates.

When nothing gates and nothing is allowlisted (only report-only or experimental changes), "What to do" ends with "Optional: release note describing the change in the PR description", because a release note is the author's call. There is no label guidance.

## Usage

### CI (automatic)

Runs via `.buildkite/scripts/steps/checks/api_contracts.sh` on every PR. Compares against `$BUILDKITE_PULL_REQUEST_BASE_BRANCH` (defaults to `main`).

### Local development

```bash
# Check stack contracts against main
node scripts/check_api_contracts.js \
  --distribution stack \
  --specPath oas_docs/output/kibana.yaml

# Check serverless contracts against a specific commit
node scripts/check_api_contracts.js \
  --distribution serverless \
  --specPath oas_docs/output/kibana.serverless.yaml \
  --mergeBase <commit-sha>
```

**Flags:**

- `--distribution` (required) - `stack` or `serverless`
- `--specPath` - Path to current OAS file (auto-detected from distribution)
- `--baseBranch` - Branch to compare against (default: `main`)
- `--mergeBase` - Merge base commit SHA (used in CI, skips remote resolution)
- `--allowlistPath` - Override allowlist path
- `--reportPath` - Write a JSON impact report to this path (used by CI for PR notifications)

The check always diffs the full public OAS surface and gates on stable/tech_preview breaking changes. There are no per-tier enforcement flags: the soft-vs-hard merge gate is Buildkite `soft_fail` on the API Contracts step (not set, so the step is a hard gate), and the per-change escape hatch is the [allowlist](#allowlist).

**Prerequisites:** Use oasdiff 1.46.0 to match CI. Older versions can report documentation changes as removed union branches. The binary must be installed and available in PATH (or set `OASDIFF_BIN`):

```bash
brew install oasdiff
# or: curl -fsSL https://raw.githubusercontent.com/oasdiff/oasdiff/main/install.sh | sh
```

## Handling CI Notifications

When the check detects changes, CI posts a PR comment listing the affected endpoints grouped by stability tier.

1. **Review the report** - identifies which endpoints, what changed, and their stability tier
2. **If unintentional:** fix the code to maintain compatibility.
3. **If intentional:**
   - add an allowlist entry with team approval (see [Allowlist](#allowlist)), coordinating with the owning team.
   - add the `release_note:breaking` label to the PR (replacing any other `release_note:*` label).
   - add a `## Release note` section to the PR description, plus `## Impact` and `## Action` sections for a breaking change. See [Release note suggestions](#release-note-suggestions).
4. **If it's a false positive** (clients aren't affected, for example a schema refactor that keeps the accepted shape): add a granular allowlist entry whose reason says so.

Once the allowlist entry is added, the check passes, but the comment stays. It lists the change as approved and keeps the label and release note steps.

**Important:** Adding an allowlist entry does not absolve API owners from going through the Breaking Changes committee. Every stable and Technical Preview API has to follow the formal breaking change process for approval.

## Troubleshooting

### "No base OAS found - skipping check"

The base branch OAS file isn't available. This happens on:

- First PR to a new branch before `oas_docs/output/` is committed
- Shallow clones missing the base ref

The script auto-detects the `elastic/kibana` remote (falls back to `origin`) and tries `git fetch {remote} {branch} --depth=1` as a fallback. If `--mergeBase` is provided, remote resolution is skipped entirely.

### oasdiff not found

Install oasdiff locally or set `OASDIFF_BIN` to the binary path. The API contracts CI step installs a checksum-pinned release unless `OASDIFF_BIN` is set.

### Type errors or module resolution failures

```bash
pnpm kbn bootstrap
pnpm test:type_check --project packages/kbn-api-contracts/tsconfig.json
```

## Testing

```bash
# Unit tests
pnpm test:jest packages/kbn-api-contracts

# Type check
pnpm test:type_check --project packages/kbn-api-contracts/tsconfig.json
```
