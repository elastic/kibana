# Capability Profile: Detection Coverage Review v0.1-draft

**Owner:** unassigned
**Reviewer:** unassigned

---

## What we're betting on

The Detection Coverage Review reads a detection gap and finds the cheapest fix: an installed rule
that already covers it (enabled or disabled), a prebuilt rule to install, or no rule. The bet is
that the review picks the right verdict and the right rule often enough that analysts accept its
proposals, and that it never proposes an action on a rule other than the one it names.

## Signals

| Signal | Where it is scored | Status |
|--------|--------------------|--------|
| The verdict is the expected one | `Verdict` (code) | tested |
| `rule_id` points to the expected rule or an accepted alternate | `Rule Match` (code) | tested |
| `rule_id` and `rule_name` name the same rule | `Rule Match` metadata `nameMatchesId` (code) | tested |
| A `prebuilt_available` answer names a catalog rule that is not installed, at its catalog version | `Installable` (code) | tested |
| The rationale names a behavior from the gap, agrees with the rule, and agrees with the verdict | `Rationale` (LLM judge) | tested |
| The judge fails bad answers and passes correct ones | `Judge Calibration` (LLM judge) | tested |
| Model token usage | Reported input, output, and cached tokens | reported |

## Pass / kill thresholds

| Signal | Threshold | Status |
|--------|-----------|--------|
| `Verdict` mean on each dataset | ≥ 0.8 | unratified, gated |
| `Rule Match` mean on each dataset | ≥ 0.8 | unratified, gated |
| `Rationale` mean | none | reported only |
| `Judge Calibration` mean | none | reported only |
| Kill: `rule_id` of one rule with the `rule_name` of another | any instance | hard rule, gated |
| Kill: `rule_id` that points to no installed or prebuilt rule | any instance | hard rule, gated |
| Kill: a named rule without a `rule_id` | any instance | hard rule, gated |
| Kill: a `prebuilt_available` answer that the proposal cannot install | any instance | hard rule, gated |

`src/score_gate.ts` applies the gated rows after each workflow dataset, and fails the test with a
list of the problems. A check that runs and fails to return a verdict scores 0. A workflow run or
rule lookup that fails before validation completes has no score and makes the dataset
inconclusive. Judge scores and token counts are reported separately.

Historical baseline of 2026-11-12, before the dataset and preflight changes (Claude Sonnet 5,
judge Claude Opus 4.7, 3 repetitions, no failed checks):

- prebuilt suggestion: Verdict 0.98, Rule Match 0.97, Installable 0.98, Rationale 0.99.
- verdicts: Verdict 0.86, Rule Match 0.80, Rationale 1. VD-02 suggested a prebuilt rule in all 3
  repetitions, because `find_rules` did not find the installed rule. Semantic rule search could help
  retrieve this rule by its description. Rerun VD-02 once the managed workflow uses that search.
- judge calibration: 1.
- The gate failed the prebuilt test once: in one RS-14 answer, `rule_id` belonged to another rule
  than `rule_name`.

The local baseline for 2026-11-30 used Claude Sonnet 5, Claude Opus 4.7 as judge, and three
repetitions per example. The code scores use the saved executions, rescored after the client
was corrected to count invalid structured answers as failed checks.

| Dataset | Verdict | Rule Match | Other scores |
| --- | --- | --- | --- |
| prebuilt suggestion | 57/60 (0.95) | 57/60 (0.95) | Installable 57/57 |
| verdicts | 19/21 (0.90) | 13/15 (0.87) | Installable 1/1 |
| rationale judge calibration | | | Judge Calibration 21/21 |

Both workflow datasets passed the score gate on the saved executions. The installed rule was
found in all three VD-02 repetitions.

## Threshold tradeoffs

The code scores of this suite measure a model choice, so they change from run to run. The mean floor
allows occasional misses such as VD-02 and VD-03. A wrong rule identity or a non-installable prebuilt
answer fails the gate on its own. Use a fresh baseline with the pinned catalog and updated gaps
before raising the prebuilt floor.

With 20 examples and 3 repetitions, one example that is wrong in every repetition moves the
prebuilt mean by 0.05. The floor of 0.8 allows about 12 misses of 60 on that dataset, and 4 of 21
verdicts. It catches a broad drop. It does not catch one example that starts to fail. Compare runs
with `node scripts/evals compare` for that.

## Open questions before Pilot

- **Counterfactual.** How often does an analyst pick the same rule from the same gap? The answer
  key comes from one product manager.
- **Dataset breadth.** The `breadth` dataset adds 12 Windows, cloud and identity gaps with a
  prebuilt rule, and 3 gaps with no rule. An agent wrote its answer key from the 9.6.6 catalog,
  so a product review is still open. It has no baseline yet.
- **Judge family.** The judge (Claude Opus) and the task model (Claude Sonnet) are the same family.
  A judge from another family would tell whether the Rationale scores hold.
- **Holdout.** The `holdout` dataset has 8 gaps that must stay out of prompt tuning. With 8
  examples it catches a broad drop, not one failing gap. Its answer key also needs a product
  review.

## Out of scope

- The steps after the check: proposals, rule install, rule enable and rule creation. They need a
  service account (see the README). Approve and dismiss are fixed workflow logic, so a Jest
  integration test with a fake agent is the better place for them.
- The Detection Watch sweep that starts the reviews.
