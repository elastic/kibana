# AGENTS.md

Guidance for agents adding or changing connector specs in this package (`src/specs/<vendor>/`, `src/auth_types/`). Pooled client types in `src/lib/clients/` have their own [AGENTS.md](./src/lib/clients/AGENTS.md); read it too when you touch them.

## Read first

- The package [README.md](./README.md).
- The skills in `.claude/skills/`: `create-connector`, `build-connector`, `update-connector` while writing, and `review-connector` on your own diff before you open the PR. Its checklist and the contract tests it runs (`connector_spec_quality_contract.test.ts`, `connector_spec_contract.test.ts`) catch most of what reviewers raise on connector PRs.

## Hard rules

These are the points reviewers and Libra raised repeatedly on recent connector PRs.

1. **Bound every input.** Strings, arrays, numbers and page sizes in action inputs and config get explicit limits. Bound the combined payload, not only each value, and reject blank strings where the vendor treats an empty value as "omit" or "no condition".
2. **Pin the boundary in the schema.** Token and auth URLs are HTTPS-only and fixed or validated on the server side, not only hidden in the form. Do not send a credential to a caller-chosen host, and do not let a redirect carry it to another origin (the `review-connector` skill says when `maxRedirects: 0` is needed). Validate IDs that you put into URL paths or query strings.
3. **Do not return or log secrets.** Action outputs and step inputs can end up in logs and execution history. Do not add actions that return credentials, passwords or access passes, and ask for the narrowest OAuth scopes the actions need.
4. **Respect size, time and egress limits.** Rely on the framework's timeouts and response-size limits instead of adding custom ones. For actions that make several requests (paging, polling), bound the total across all of them. Meter egress (see the clients [AGENTS.md](./src/lib/clients/AGENTS.md) rule 6).
5. **Check the vendor API, then cite it.** Verify endpoints, defaults, pagination and field semantics against the vendor's documentation instead of assuming them, and link the documentation in the PR.
6. **Describe what the action does.** Set `scope` (`read`, `write`, `destroy`) to match the real side effects, and set `isTool` deliberately: costly or irreversible actions should not be exposed to agents. Give a destructive action an inverse where the vendor has one. Keep action and parameter descriptions in sync with what the action can do.
7. **Ids are permanent.** Use a descriptive, non-abbreviated connector id; it cannot be renamed after release. New connectors ship with `isTechnicalPreview: true` unless the owning team agreed otherwise.
8. **Keep the docs in step.** A new or changed connector updates its page under `docs/reference/connectors-kibana/` following `docs/AGENTS.md`, including `toc.yml` and the connector list snippet. Action names, labels, scopes and the marker for actions agents cannot call (such as `_(API only)_`) on the page must match the spec.

## Commands

Run from the Kibana repo root:

```bash
node scripts/jest src/platform/packages/shared/kbn-connector-specs/src/connector_spec_quality_contract.test.ts
node scripts/jest src/platform/packages/shared/kbn-connector-specs/src/connector_spec_contract.test.ts
node scripts/type_check --project src/platform/packages/shared/kbn-connector-specs/tsconfig.json
```
