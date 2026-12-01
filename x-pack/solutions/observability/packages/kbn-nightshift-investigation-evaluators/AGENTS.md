# Adding a Nightshift investigation judge

Choose the runners for a new judge based on the evidence it needs to produce a score.

- **Reference-free judges** belong in `src/shared/` when both runners can supply the evidence. Keep one grading implementation, rubric and set of prompts. Add one [registry entry](src/registry.ts) with `reference: 'none'`, a `round` adapter for online scoring, and either a `dataset` adapter for offline investigations or a `recovery` adapter for offline recovery experiments. The [recovery due-diligence judges](src/shared/recovery_due_diligence/index.ts) show how to connect both adapters to the same assessment.
- **Judges that need a dataset's expected answer** belong in `src/offline/`. Register only the `dataset` adapter with `reference: 'golden'`. Follow the [goal-pass judge](src/offline/goal_pass/index.ts) and its lazy import in the registry.
- **Alert-outcome judges** can run online because the recovery workflow supplies the later report used to grade the first round. For that case, use `src/online/alert_outcome/` and register the `round` adapter with `reference: 'alert_outcome'`.

For online scoring, set `subject` to what the judge grades (`round`, `recovery` or `memory`). Wire the judge into the workflow step that supplies its evidence. For investigation rounds, the [managed workflow](../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/nightshift_investigations/online_evals/online_evals_workflow.yaml) lists the evaluator names for each step.

Keep scoring tests beside the judge. For a shared judge, exercise both adapters with the same evidence. If the judge calls a model, use a fixed response. Cover runner selection in the [registry tests](src/registry.test.ts). For an online judge, also verify which workflow step invokes it.
