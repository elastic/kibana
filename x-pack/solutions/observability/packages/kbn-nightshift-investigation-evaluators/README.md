# Nightshift investigation evaluators

The investigation plugin and the offline investigation suite select their judges from [the registry](src/registry.ts). Each runner selects its existing judges there. For identical investigation evidence and judge responses, the evaluators produce the same scores as before.

See [Adding a Nightshift investigation judge](AGENTS.md) for instructions on choosing runners, registering a new judge and testing it.

Keep each judge's implementation, prompts and tests together. Choose its folder by which runners use it.

| Folder | What belongs here |
| --- | --- |
| [`offline/`](src/offline) | Judges used only in offline investigation experiments, including goal pass and recall usage |
| [`online/`](src/online) | Judges used only by the runtime, including the alert-outcome judges that receive a later recovery report |
| [`shared/`](src/shared) | Implementations used by both runners, including the three recovery due-diligence assessments |
| [`utils/`](src/utils) | Functions and types reused across judges, such as transcript rendering, evidence extraction and per-run caching |

| Registration field | Consumer | Evidence |
| --- | --- | --- |
| `round` | Runtime evals plugin or a replay of a recorded round | User message, tool calls and final response |
| `dataset` | Offline investigation experiment | Task output, structured hypotheses, captured trajectory and optional expected answer |
| `recovery` | Offline recovery experiment or production replay | Recovery round and available earlier rounds |

On round registrations, `subject` identifies what the judge grades. Use `'round'` for an investigation round, `'recovery'` for the recovery round's own analysis, and `'memory'` for observed memory reads and writes.

`reference` identifies the independent evidence needed for comparison. Use `'none'` when the subject supplies the evidence, `'golden'` for a dataset's expected answer, and `'alert_outcome'` for a later recovery report used to grade an earlier round. Memory judges use `subject: 'memory'` and `reference: 'none'` because the reads and writes in `referenceData` are the activity being graded. The runtime workflow chooses which registered judges to invoke on each round.

`await getOfflineDatasetJudges(invoke, { reference: 'golden' })` loads the goal-pass and cause-completeness judges and creates fresh per-experiment caches. `getInvestigationRoundJudges(readers, { subject: 'round', reference: 'none' })` selects judges for an ordinary round. Registering runtime judges leaves the offline implementations unloaded.

Register both runners on the same entry when they cover the same metric. Tool-call health has [offline](src/offline/tool_call_health) and [online](src/online/tool_call_health) implementations with distinct prompts and transcript formats. Both use one model call for the failed and empty counts. Offline explanations give the reason for each flagged step. The online judge also tags failures by cause and uses the investigation agent’s instructions and connector guides to explain when its own guidance contributed.

The recovery judges share prompts, validation and grading. The offline recovery suite excludes chat and incident records from its allowed evidence families and reports root-cause evidence as one aggregate score. Each offline recovery registration declares its score kind and direction. Each runner handles its own model attribution, retries and reporting.

The goal-pass, cause-completeness and anti-leakage rubrics were ported from Deductive at commit `7d0cc814fe19374e80300e32d1dd8e0bd659fde1`. Goal pass follows `llm_tasks/golden_goal_evaluation.py`. The other two follow `golden_ci/investigation_rewards.py`. Cause completeness adds a `software_defect` class and requires the same component and mechanism for a match.
