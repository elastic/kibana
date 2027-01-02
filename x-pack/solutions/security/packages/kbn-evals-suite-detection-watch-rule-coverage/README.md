# Detection Watch Rule Coverage Evaluation Suite

Evaluates the AlertZero Detection Coverage Review, the managed workflow
`system-security-coverage-review`. The review takes a detection gap and decides if a rule already
covers it. Its `coverage_check` step returns one verdict:

- `covered_enabled`: an installed, enabled rule detects the gap. No action.
- `covered_disabled`: an installed rule detects the gap, but it is disabled.
- `prebuilt_available`: an Elastic prebuilt rule that is not installed detects the gap.
- `no_coverage`: no rule detects the gap.

## What one example does

1. Writes a `security.coverage` knowledge indicator to `ai-index-idx-security-investigations`,
   with a fresh uuid as its id.
2. Runs the installed review with `autonomy_level: assisted`.
3. Polls the run until the `coverage_check` step has a result, and reads its structured output.
4. Cancels the run, and deletes the indicator and the conversations the run wrote.

The suite runs the review document that the alertzero plugin installs. It does not carry its own
copy of the workflow.

## Evaluators

| Evaluator | Kind | Scores |
| --- | --- | --- |
| Verdict | CODE | The verdict is the expected one. |
| Rule Match | CODE | The rule that `rule_id` resolves to is the expected rule or an accepted alternate. Any returned rule identity is checked, including in examples with no expected rule. |
| Installable | CODE | For `prebuilt_available`: `rule_id` is a catalog rule that is not installed, and `prebuilt_version` is its catalog version. |
| Candidate Recall | CODE | The search handed the check the expected rule or an accepted alternate. A 0 here is a search miss; a 0 in Rule Match with a 1 here is the check's. Reported only, not gated. |
| Rationale | LLM | The judge model answers 3 questions about `rationale_summary` and `rationale`: it names a behavior from the gap, its claims about the rule agree with the rule description and query, and it does not contradict the verdict. |
| Reported input, output, and cached tokens | CODE | Counts from the `coverage_check` step's `metadata.usage`, reported for model cost comparisons. |

The judge sees the gap, the answer, and the rule that the answer names. It does not see the
answer key. It cannot see the other rules in the space, so it does not catch a false "no installed
rule detects this". Verdict catches that case.

## When a test fails

After each workflow dataset, `src/score_gate.ts` fails the test in these cases:

- An answer names a rule without an ID, its `rule_id` cannot be resolved or disagrees with its
  `rule_name`, or a `prebuilt_available` answer cannot be installed.
- The `Verdict` or `Rule Match` mean of the dataset is below 0.8. A check that runs and fails to
  return a verdict scores 0. Examples without an expected rule have no Rule Match score.
- A workflow run or rule lookup fails and leaves validation incomplete. These failures have
  no score and appear separately in the gate output.

The LLM judge and token counts are reported only. Judge calibration preserves missing scores
when lookup or judging fails. `CAPABILITY_PROFILE.md` gives the reasons for these
thresholds.

## Datasets

- `prebuilt suggestion` (20 examples): Linux gaps from the product answer key. Only a prebuilt rule
  covers each gap. Each example lists the primary rule, accepted alternates, and decoys.
- `breadth` (15 examples): 4 Windows, 4 cloud (AWS, Azure, GCP) and 4 identity (Okta, Entra ID,
  Google Workspace) gaps that only a prebuilt rule covers, and 3 gaps that no rule covers (Modbus
  on an OT network, RACF on z/OS, Snowflake). An agent wrote this answer key from the prebuilt
  catalog.
- `holdout` (8 examples): Windows, cloud, identity and Linux gaps, 7 with a prebuilt rule and 1
  with no rule. They check that prompt tuning does not overfit the other datasets, so do not read
  them when you tune the review prompt. An agent wrote this answer key too.
- `verdicts` (7 examples): the test installs 4 custom rules (2 enabled, 2 disabled) and removes
  them at the end. The examples expect `covered_enabled`, `covered_disabled`, and `no_coverage`.
- `rationale judge calibration` (7 examples): written answers, no workflow run. 2 are correct
  and 5 have one known fault each. The `Judge Calibration` evaluator scores 1 when the judge
  passes a correct answer, or fails a bad answer on the question that the fault breaks. A judge
  that passes everything scores 0 on each bad answer, so 2 of 7 in total.

## Model under test

The `coverage_check` step takes its model from the `alertzero_efficient` inference feature, not
from `--model`. Before the first example, the suite sets that feature to the `--model` endpoint, and
it restores the previous setting at the end. An example on any other model stops the run.

Preflight installs the latest `security_detection_engine` and verifies Fleet's per-package result
and that each expected prebuilt rule is available and uninstalled. When Elastic deprecates a rule
that a dataset expects, the preflight fails. Update the dataset to the rule that replaces it.

The review opens its investigation through an AlertZero route, which answers 404 while
`securitySolution:enableAlertZero` is off. Preflight turns the setting on in the default space,
and the cleanup restores the previous value.

## Runs as the eval user, not as a service account

In production, the Detection Watch sweep starts the review as the worker service account. The
suite starts the review through the workflows API as the eval user. The steps after the check
create proposals and start rule creation, and they need a service account, so they fail. That is
intended: the suite scores only the check, and the failure stops the review before it changes
anything on the stack.

## Cleanup

- Each example removes its run, indicator, and investigation in a `finally` block. The client
  reads the investigation id from the step `INVESTIGATION_STEP_ID` (`src/constants.ts`). The
  preflight fails if the installed review does not have this step, so a rename cannot leave open
  investigations behind.
- A transient polling error is retried. A remaining API error is recorded on that example.
  A run on the wrong model ends the experiment, and the worker teardown removes open runs.
- If fixture installation fails, the suite requests deletion of every rule it attempted to create.
- Before the first example, the suite deletes the indicators that a killed run left behind. They
  carry the tag `eval:detection-watch-rule-coverage`. A pending indicator would otherwise start real
  reviews when the Detection Watch sweep runs on this stack.
- Run one eval at a time on a stack. The cleanup deletes every indicator with the eval tag, and the
  model pin changes a setting for the whole stack, so a second run on the same stack breaks the
  first. On CI, each step has its own stack.
- The conversation of the check step is private. With basic authentication, the delete API answers
  404 for it, so it can stay on a local stack.

## Running

```bash
# Starts a local stack, runs all tests 3 times
node scripts/evals start --suite detection-watch-rule-coverage \
  --model <connector> --judge <connector>

# Only the judge calibration
node scripts/evals start --suite detection-watch-rule-coverage \
  --model <connector> --judge <connector> --grep "rationale judge fails bad answers"
```

On CI, add the label `evals:detection-watch-rule-coverage` to a PR. The suite has no weekly run.
