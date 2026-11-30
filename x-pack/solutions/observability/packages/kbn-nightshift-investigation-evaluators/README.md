# Nightshift investigation evaluators

The investigation plugin and the offline investigation suite select their judges from [the registry](src/registry.ts). Register a judge there with the evidence it consumes and the reference it requires.

Keep each judge's implementation, prompts and tests together. Choose its folder by which runners use it.

| Folder | What belongs here |
| --- | --- |
| [`offline/`](src/offline) | Judges used only in offline investigation experiments, including goal pass and recall usage |
| [`online/`](src/online) | Judges used only by the runtime, including the alert-outcome judges that receive a later recovery report |
| [`shared/`](src/shared) | Judges used by both runners. Tool-call health and the three recovery due-diligence judges live here |
| [`utils/`](src/utils) | Functions and types reused across judges, such as transcript rendering, evidence extraction and per-run caching |

| Registration field | Consumer | Evidence |
| --- | --- | --- |
| `round` | Runtime evals plugin or a replay of a recorded round | User message, tool calls and final response |
| `dataset` | Offline investigation experiment | Task output, structured hypotheses, captured trajectory and optional expected answer |
| `recovery` | Offline recovery experiment or production replay | Recovery round and available earlier rounds |

Use `reference: 'none'` when the judge can grade the evidence on its own, `'golden'` for a dataset answer, and `'alert_outcome'` for the report from a later recovery. The runtime can register alert-outcome judges because its recovery workflow supplies that report. The workflow still chooses which registered judges to invoke on each round.

For example, `getOfflineDatasetJudges(invoke, { reference: 'golden' })` selects the goal-pass and cause-completeness judges. `getInvestigationRoundJudges(readers, { subject: 'round', reference: 'none' })` selects judges that can grade an ordinary round without a reference. Each call to `getOfflineDatasetJudges` creates fresh per-experiment caches.

Register both runners on the same registry entry when a judge runs in both places. Tool-call health keeps each runner's original prompt and transcript format. Both runners use one model call for the failed and empty counts. Offline explanations give the reason for each flagged step. Online explanations summarize the flagged calls. The recovery judges share prompts, validation and grading. The offline recovery suite excludes chat and incident records from its allowed evidence families and reports root-cause evidence as one aggregate score. Each runner handles its own model attribution, retries and reporting.

The goal-pass, cause-completeness and anti-leakage rubrics were ported from Deductive at commit `7d0cc814fe19374e80300e32d1dd8e0bd659fde1`. Goal pass follows `llm_tasks/golden_goal_evaluation.py`. The other two follow `golden_ci/investigation_rewards.py`. Cause completeness adds a `software_defect` class and requires the same component and mechanism for a match.
