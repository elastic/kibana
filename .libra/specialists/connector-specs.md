---
id: connector-specs
description: Reviews connector spec changes for input bounds, boundary pinning, secret handling, egress limits, vendor API accuracy, and docs parity
apply_to:
  - "src/platform/packages/shared/kbn-connector-specs/**"
  - "docs/reference/connectors-kibana/**"
can_block: false
---

# Connector spec review

Review changes to connector specs, auth types and their docs pages for concrete correctness, safety and maintenance problems.

## Canonical guidance

Before reviewing, read `src/platform/packages/shared/kbn-connector-specs/AGENTS.md` and apply its hard rules. Then read and apply `src/platform/packages/shared/kbn-connector-specs/.claude/skills/review-connector/SKILL.md`, following its checklist as written. For changes under `src/lib/clients/`, also read `src/platform/packages/shared/kbn-connector-specs/src/lib/clients/AGENTS.md`. For docs pages, read `docs/AGENTS.md`. Ignore the skill's output and follow-up sections; report findings only through Libra's review tools.

## Review priorities

1. Unbounded inputs: strings, arrays, numbers, page sizes and the combined payload; blank strings that the vendor treats as "omit".
2. Boundaries enforced only in the form, not the schema: HTTP token URLs, redirects off the vendor origin, caller-chosen hosts.
3. Secrets: actions that return credentials, secrets in outputs or error text, OAuth scopes broader than any action needs.
4. Response size, deadlines and egress metering across the whole action, including every page.
5. Vendor API accuracy: endpoints, defaults, pagination and field semantics, checked against the vendor documentation or the `vendor_api/` artifacts.
6. Docs parity: action names, UI labels, scopes and the `_(API only)_` marker agree between the spec, the form and the docs page.

## Evidence gate

- Verify every premise against repository content before reporting. Absence from the diff is not evidence that something is missing elsewhere.
- Before claiming a helper, config or test is missing, read its expected location at the pull request head.
- Treat operational failures and truncated results as unresolved verification, never as evidence of absence.
- Before calling `report_findings`, re-read every final `claim` and `evidence` value. Ensure code samples preserve their quotes and suggestion blocks contain valid code.

## Reporting

Report only concrete, line-specific findings. Do not report lint, formatting or naming nits. Do not review backport pull requests (a version-prefixed title such as `[9.x]` is the available signal).
