# Adding a Nightshift investigation judge

Choose the runners for a new judge based on the evidence it needs to produce a score.

- **Reference-free judges** belong in `src/shared/` when both runners can supply the evidence. Keep one grading implementation, rubric and set of prompts. Add one [registry entry](src/registry.ts) with `reference: 'none'`, a `round` adapter for online scoring, and either a `dataset` adapter for offline investigations or a `recovery` adapter for offline recovery experiments. The [recovery due-diligence judges](src/shared/recovery_due_diligence/index.ts) show how to connect both adapters to the same assessment.
- **Judges that need a dataset's expected answer** belong in `src/offline/`. Register only the `dataset` adapter with `reference: 'golden'`. Follow the [goal-pass judge](src/offline/goal_pass/index.ts) and its lazy import in the registry.
- **Alert-outcome judges** can run online because the recovery workflow supplies the later report used to grade the first round. For that case, use `src/online/alert_outcome/` and register the `round` adapter with `reference: 'alert_outcome'`.

The [stored recovery spec](../kbn-evals-suite-nightshift-investigations/evals/recovery/stored.spec.ts) runs the default `dataset` judges and adds the `recovery` judges. If a new dataset judge's rubric applies only to ordinary investigations, add its evaluator name to `excludeEvaluators` in that spec.

For online scoring, set `subject` to what the judge grades and wire it into the corresponding caller.

- For `round` or `recovery`, add the evaluator name to the step that supplies its evidence in the [investigation round workflow](../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/nightshift_investigations/online_evals/online_evals_workflow.yaml).
- For `memory`, the [agent optimization workflow](../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/nightshift_investigations/agent_optimize/agent_optimize_workflow.yaml) calls `nightshift.onlineEvals.scoreMemory`. Its [handler](../../plugins/nightshift_investigations/server/step_definitions/score_memory_online_evals.ts) explicitly selects the read and write judges based on the available memory activity. Update that selection to include the new judge's name and version when its evidence is available.

Keep scoring tests beside the judge. For a shared judge, exercise both adapters with the same evidence. If the judge calls a model, use a fixed response. Cover runner selection in the [registry tests](src/registry.test.ts). For an online judge, also test selection in the round workflow or the memory handler.
