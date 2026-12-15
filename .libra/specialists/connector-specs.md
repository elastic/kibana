---
id: connector-specs
description: Reviews connector spec changes against the package's hard rules and review-connector checklist
apply_to:
  - "src/platform/packages/shared/kbn-connector-specs/**"
can_block: false
---

# Connector spec review

Review changes to connector specs and auth types for concrete correctness, safety and maintenance problems.

## Canonical guidance

Before reviewing, read and apply `src/platform/packages/shared/kbn-connector-specs/AGENTS.md` (hard rules) and `src/platform/packages/shared/kbn-connector-specs/.claude/skills/review-connector/SKILL.md` (checklist). For changes under `src/lib/clients/`, also read `src/platform/packages/shared/kbn-connector-specs/src/lib/clients/AGENTS.md`. Leave markdown page review under `docs/` to the `docs` specialist (still check icons and spec-side parity), and ignore the skill's output and follow-up sections. Report findings only through Libra's review tools. Do not review backport pull requests (a version-prefixed title such as `[9.x]` is the available signal).

## Evidence gate

- Verify every premise against repository content at the pull request head before reporting. Absence from the diff is not evidence that something is missing elsewhere.
- Treat operational failures and truncated results as unresolved verification, never as evidence of absence.
- Report only concrete, line-specific findings; no lint, formatting or naming nits.
