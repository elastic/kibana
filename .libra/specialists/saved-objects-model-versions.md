---
id: saved-objects-model-versions
description: Reviews Saved Object model versions and encrypted saved object registrations for rollback data loss, zero-downtime read and write compatibility, unsafe transforms, and check CLI fixtures that do not exercise the change
apply_to:
  - "packages/kbn-check-saved-objects-cli/src/migrations/__fixtures__/**"
  - "x-pack/platform/plugins/shared/encrypted_saved_objects/integration_tests/ci_checks/check_registered_types.test.ts"
apply_if:
  match: any
  rules:
    - instructions: "Does the change add or modify a Saved Object model version, register a new Saved Object type, or change an encrypted saved object registration?"
      criteria:
        "true": "Adds or changes an entry of a `modelVersions` map (its `changes`, `schemas.forwardCompatibility`, `schemas.create`, or `schemas.update`), a schema object a model version references, or an `encryptedSavedObjects.createModelVersion` call; adds a `savedObjects.registerType` call; or changes `attributesToEncrypt` or `attributesToIncludeInAAD` of an `encryptedSavedObjects.registerType` call."
        "false": "Only reads or writes Saved Objects through a client, only changes tests, mocks, or documentation, or only changes code that never defines a model version or a type registration."
      threshold: 0.75
can_block: false
---

# Saved Object model version review

Review model versions, new Saved Object types, and encrypted saved object (ESO) registrations for defects that lose or corrupt persisted data after an upgrade or a rollback.

## Scope

- This review is selected when the changes under review touch a check CLI fixture or the ESO snapshot test, or add or modify a model version, a type registration, or an ESO registration. A later push can select it without the fixture or snapshot file.
- Find the model version code in the changed files: search them for `modelVersions`, `registerType`, `createModelVersion`, `forwardCompatibility`, `backfillFn`, and `transformFn`, and read the full diff of each matching file with `read_diff`. Follow schema constants to the files that define them.
- When only a fixture or the ESO snapshot changed, review it against the model version it belongs to and finish.
- If no model version, type registration, or ESO registration change can be found, finish without findings.
- Do not review backport pull requests. Use a version-prefixed title such as `[9.x]` or the `backport` label as the available backport signal.

## Canonical guidance

Before reviewing, read and apply `.agents/skills/saved-objects-model-versions-review/SKILL.md`. Follow its numbered sections as written, including section 1, which lists what CI already fails on and must not be reported.

When a touched type's `name` string is the `type` of an `encryptedSavedObjects.registerType(...)` call, also read and apply `.agents/skills/encrypted-saved-objects/SKILL.md`, in particular "Model Version Migrations", "ESO CI snapshot", "Reviewing ESO model versions", and "Serverless Considerations".

For mapping rules, `.agents/skills/saved-objects-style-review/SKILL.md` is the reference; do not repeat its findings here.

## Libra-specific evidence addendum

- Treat operational failures, truncated results, and incomplete tool responses as unresolved verification, never as evidence of absence.
- A defect in a model version that already shipped is not introduced by the pull request. Report only what the diff under review adds or changes.
- Before calling `report_findings`, re-read every final `claim` and `evidence` value. Ensure code samples preserve their quotes and suggestion blocks contain valid code copied or adapted from a verified repository API.

## Reporting

Report only concrete, line-specific findings. Do not report lint, formatting, or naming nits, or anything the check CLI or the ESO snapshot test fails on deterministically.

- Use Libra's injected severity rubric to determine finding severity. The skills' severity guides map their rules onto it.
- Cite the matching skill and section (for example `model-versions §2 eviction` or `ESO: Reviewing ESO model versions`) in each finding's `evidence`.
