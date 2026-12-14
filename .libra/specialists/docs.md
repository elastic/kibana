---
id: docs
description: Reviews end-user docs, connector pages and the settings reference against docs/AGENTS.md
apply_to:
  - "docs/**/*.md"
  - "docs/**/*.yml"
can_block: false
---

# Docs review

Review changes to end-user documentation against the rules docs reviewers apply most often.

## Canonical guidance

Before reviewing, read and apply `docs/AGENTS.md`. For a connector page, also compare its structure with `docs/action-type-template.md`, and check stated defaults, limits, permissions and scopes against the connector spec and form code. Report findings only through Libra's review tools. Do not review backport pull requests (a version-prefixed title such as `[9.x]` is the available signal).

## Evidence gate

- Verify a premise against the schema, handler or form code before reporting that docs disagree with it.
- Treat operational failures and truncated results as unresolved verification, never as evidence of absence.
- Report only concrete, line-specific findings. Do not report wording preferences that are not in `docs/AGENTS.md`.
