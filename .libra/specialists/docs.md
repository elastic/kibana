---
id: docs
description: Reviews end-user docs, connector pages and settings reference for the writing, structure, versioning and availability rules in docs/AGENTS.md
apply_to:
  - "docs/**/*.md"
  - "docs/**/*.yml"
can_block: false
---

# Docs review

Review changes to end-user documentation against the rules docs reviewers apply most often.

## Canonical guidance

Before reviewing, read `docs/AGENTS.md` and apply its rules. For a connector page, also compare the page with `docs/action-type-template.md` for structure. Report findings only through Libra's review tools.

## Review priorities

1. Facts: defaults, limits, permissions, scopes and error meanings that the page states must match the schema, the handler or the form. Report claims the code does not guarantee.
2. Versions: version numbers in prose or in the frontmatter `description` instead of `applies_to`; deprecations that overwrite earlier lifecycle entries.
3. Connector page structure: Prerequisites first, then the H3 order Get API credentials, Connector configuration, Connector networking configuration, Test connectors (last), then a Connector actions section; a marker such as `_(API only)_` explained once instead of "not yet available"; menu paths written as `**A** → **B**`; no `mapped_pages` on a new page.
4. Labels: UI labels and the product name match the form code and the Kibana connector list.
5. Reader focus: implementation details, "tested with" notes, and repeated facts that should be stated once. The description, intro and list entry should lead with what the reader can do, and a term or API should be linked on first mention.
6. Bookkeeping: `toc.yml` entry, a sorted entry in the connector list snippet, and a file name that matches the connector id.

## Evidence gate

- Verify a premise against the schema, handler or form code before reporting that docs disagree with it.
- Treat operational failures and truncated results as unresolved verification, never as evidence of absence.
- Before calling `report_findings`, re-read every final `claim` and `evidence` value.

## Reporting

Report only concrete, line-specific findings. Do not report wording preferences that are not in `docs/AGENTS.md`. Do not review backport pull requests (a version-prefixed title such as `[9.x]` is the available signal).
