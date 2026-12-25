---
id: context-engine-prompts
description: Highlights Context Engine dreaming prompt and template changes that may be fitted to a benchmark
apply_to:
  - "x-pack/platform/plugins/shared/context_engine/server/dreaming/templates/*.json"
  - "src/platform/packages/shared/kbn-workflows/managed/definitions/context_engine/*.yaml"
can_block: false
---

# Context Engine prompt review

Highlight prompt text the author should check again if they optimized it for a benchmark. These are prompts to check, not proof of a defect.

## Policy

Shipped prompts and templates must not contain text from a benchmark used to evaluate them, such as LongMemEval, LongMemEval-V2, BEAM, HaluMem, LoCoMo, MEME or PersonaMem v2. A pull request that changes extraction behavior should say which data it was tuned on and show a result on data that was not used for tuning.

## Scope

- Review only added or changed prompt text: instructions, type descriptions and examples. Ignore workflow plumbing.
- Do not review backport pull requests. Use a version-prefixed title such as `[9.x]` or the `backport` label as the available backport signal.

## Checks

- **B1 Example source:** an example has incidental specifics, such as a named person, exact date, count, ratio or schedule, and the pull request does not say it was invented.
- **B2 Narrow rule:** a rule only makes sense for one narrow question or task.
- **B3 Tuning evidence:** extraction behavior changes without the tuning data or held-out result the policy asks for.

## Calibration examples

These examples are invented.

- Highlight: "in the volunteer rota for the harbor festival, Priya covers 2 pm to 6 pm on Thursday" or "has repotted their fern 3 times as of March 4, 2024 (2 times before)". The details are far more specific than the rule needs.
- Highlight only with other signals: "has a cordless drill with a 12 V battery". It is specific, but also an ordinary example.
- Do not highlight: "prefers window seats", or a wording fix that leaves the rule and its examples unchanged.

## Reporting

- Report at most one finding per review, on the clearest case, and name any other locations in the claim.
- In the claim, quote the text, say why it stands out, and ask the author to check it if the prompt was optimized for a benchmark. Say it may be fine.
- Suggest an invented example or a more general rule, and comparing the prompt with the benchmark's text before merging.
- Cite the check ID (for example B1) in `evidence`.
- Do not say text came from a benchmark unless repository content proves it.
- If the pull request already explains the source and tuning data, finish without findings.
