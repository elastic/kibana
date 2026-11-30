# Nightshift investigation evaluators

The investigation plugin and the offline investigation suite select their judges from [the registry](src/registry.ts). Register a judge there with the evidence it consumes and the reference it requires.

| Registration field | Consumer | Evidence |
| --- | --- | --- |
| `round` | Runtime evals plugin or a replay of a recorded round | User message, tool calls and final response |
| `dataset` | Offline investigation experiment | Task output, structured hypotheses, captured trajectory and optional expected answer |
| `recovery` | Offline recovery experiment or production replay | Recovery round and available earlier rounds |

Use `reference: 'none'` when the judge can grade the evidence on its own, `'golden'` for a dataset answer, and `'alert_outcome'` for the report from a later recovery. The runtime can register alert-outcome judges because its recovery workflow supplies that report. The workflow still chooses which registered judges to invoke on each round.

For example, `getOfflineDatasetJudges(invoke, { reference: 'golden' })` selects the goal-pass and cause-completeness judges. `getInvestigationRoundJudges(readers, { subject: 'round', reference: 'none' })` selects judges that can grade an ordinary round without a reference. Each call to `getOfflineDatasetJudges` creates fresh per-experiment caches.

When a judge runs in both places, register both adapters against the same assessment. The tool-call health judge uses one prompt for its failed and empty counts. The recovery judges share prompts, validation and grading. The offline recovery suite excludes chat and incident records from its allowed evidence families and reports root-cause evidence as one aggregate score. Each runner handles its own model attribution, retries and reporting.
