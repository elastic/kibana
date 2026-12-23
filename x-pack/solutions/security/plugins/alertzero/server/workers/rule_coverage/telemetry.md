# How the Rule Coverage Worker reports

The Worker's global sweep reports the run, and each review reports its own detection gap. Its own events are under [Events](#events); the envelope and the events every Worker shares are in the [telemetry README](../../telemetry/README.md).

| Workflow | Step | `event` | Where |
|---|---|---|---|
| `coverage_sweep.yaml` | `report_worker_run_completed` | `worker_run_completed` | Right before `emit_result` |
| `coverage_sweep.yaml` | `report_worker_blocked` | `worker_run_completed` | Right before `fail_context_engine_unavailable`, when a dependency check fails |
| `coverage_review.yaml` | `report_investigation_closed_resolved`, `_dismissed` | `worker_investigation_closed` | Right after each close in the `close_investigation` switch |
| `coverage_review.yaml` | `report_investigation_closed_declined` | `worker_investigation_closed` | Right after `close_investigation_declined`, in the entry gate's `dismissed` arm |
| `coverage_review.yaml` | `report_review_completed_declined` | `rule_coverage_review_completed` | Right before `stop_declined`, in the entry gate's `dismissed` arm |
| `coverage_review.yaml` | `report_review_completed_undecided` | `rule_coverage_review_completed` | Right before `stop_expired`, in the entry gate's `expired` arm |
| `coverage_review.yaml` | `report_review_completed` | `rule_coverage_review_completed` | Right before `emit_result` |
| `coverage_review.yaml` | `report_check_usage` | `rule_coverage_check_usage` | Right after `report_review_completed`, when the check reported its usage |

The review finds or creates its Investigation through `routes/investigations/find_or_create_investigation.ts`, which reports `worker_investigation_reopened` from TypeScript when a re-review lands on an Investigation an earlier review closed (see the [telemetry README](../../telemetry/README.md)). The route counts the reopen only after reading the execution the body names from workflows management and finding it is a run of the Worker's review workflow; a reopen made by calling the route by hand is not a Worker's and is not reported.

The review reports a manual entry gate in the gate's own arm: `entry_gate: declined` or `undecided` (with `decision: none`) right before the step that ends the run. The review's main report sends `approved` or `skipped`.

## Runs

| `candidates_found` | `items_dispatched` | `items_in_flight` | `source_read_failed` / `lookup_failed` |
|---|---|---|---|
| Pending gap indicators in the lookback window | Reviews started | Earlier reviews plus the ones started | The indicator search, unless the gaps index is missing / the active-review lookup |

The sweep does not report `items_failed`. It starts its reviews without waiting for them, so the review decisions come from each review's own event.

- `blocked_precondition` with `degraded_reason: dependency_unavailable` when the Context Engine or AlertZero check fails; the run then ends before the search. `failed_source_unavailable` when the gaps index is unreadable (for example closed). A missing gaps index is an empty queue, since the index does not exist until the first gap is written, so it reports `empty_nothing_pending`, like a search with no pending indicator. `empty_at_capacity` when indicators are pending but no review slot is free, `degraded_partial` when the open-review ceiling left fewer free slots than the batch size and cut the batch short (both with `degraded_reason: capacity`), `produced` otherwise. A batch smaller than the queue with slots to spare is still `produced`.
- A failed lookup that the sweep carries on without gives `degraded_reason: dependency_unavailable`.

## Rule type and source

The review reads them from the rule the review is about: the one it proposes to enable, install or confirm, read back after the change when there was one. A proposed new rule is always `esql` and `custom`, since rule creation only drafts ES|QL. An install proposal is `prebuilt` even when the install didn't land, and then has no `rule_type`. The review passes the rule's own `type`, which the step maps: `machine_learning` to `ml`, `saved_query` to `query`, and any type outside the list to `other`. A rule is `prebuilt` when its `rule_source.type` is `external` or it is `immutable`.

## Applied

The review sends `applied` only when the change landed, and `approved_not_applied` when an approved change did not. It re-reads the rule after an approved enable or install, and requires it enabled.

## Closes

| Close | `close_reason` |
|---|---|
| Decision applied: read back from the close, which writes `resolved`, or `other` when the analyst only acknowledged a report | `resolved` or `other` |
| Proposal dismissed | `other` |
| Entry gate declined | `other` |

## Proposal id

The review sends the id of its coverage proposal, which is whichever of the enable, install, confirm, report or create-rule proposals ran. [Matching a review to its decision](../../telemetry/README.md#matching-a-review-to-its-decision) explains how to match it to the analyst's decision.

## Events

Each event takes this input on the `alertzero.reportWorkerOutcome` step (see the [step README](../../step_types/report_worker_outcome/README.md)):

| `event` | Reports | Fields |
|---|---|---|
| `rule_coverage_review_completed` | `alertzero_rule_coverage_review_completed` | `verdict`, `proposal_kind`, `decision`, `entry_gate` (required), `applied`, `approved_not_applied`, `rule_created`, `creation_skipped`, `creation_failed`, `check_failed`, `ki_processed` (flags), `rule_type` (the rule's own `type`, which the step maps to the event's vocabulary), `rule_source` (optional), `investigation_id` (UUID, required unless `check_failed`), `proposal_id` (UUID, optional) |

### `alertzero_rule_coverage_review_completed`

Emitted by a Rule Coverage review for one detection gap (a knowledge indicator), when it ends.

| Field | Type | Required | Description |
|---|---|---|---|
| envelope | | | See [the envelope](../../telemetry/README.md#the-envelope) |
| `verdict` | keyword | yes | The coverage check's verdict: `covered_enabled`, `covered_disabled`, `prebuilt_available`, `no_coverage` or `none` |
| `entry_gate` | keyword | yes | `skipped` (no entry gate ran: assisted autonomy, or no Investigation was opened), `approved`, `declined` or `undecided` (nobody answered it). A declined or unanswered gate ends the review, so its event has `decision: none` |
| `proposal_kind` | keyword | yes | What the review proposed: `enable_rule`, `install_prebuilt_rule`, `create_rule`, `confirm_coverage`, `manual_follow_up` (an action-less report when the check's result could not be acted on) or `none` |
| `decision` | keyword | yes | `approved`, `dismissed`, `undecided` (a proposal nobody decided) or `none` (no proposal) |
| `applied` | boolean | yes | Whether an approved enable or install landed, confirmed by re-reading the rule |
| `approved_not_applied` | boolean | yes | Whether an approved enable or install did not land. The indicator then stays pending |
| `rule_created` | boolean | yes | Whether a new rule was created for the gap |
| `rule_type` | keyword | no | The type of the rule the review is about (the one it proposed to enable, install, confirm or create): `query`, `eql`, `esql`, `threshold`, `new_terms`, `ml`, `threat_match` or `other` (`ml` is machine learning; `query` includes saved query), mapped by the step from the rule's own `type`. Absent when there is none |
| `rule_source` | keyword | no | `prebuilt` or `custom`, for the same rule. Absent when there is none |
| `creation_skipped` | boolean | yes | Whether the rule-creation run completed without proposing a rule |
| `creation_failed` | boolean | yes | Whether the rule-creation run failed |
| `check_failed` | boolean | yes | Whether the indicator was not found or the check returned no verdict |
| `ki_processed` | boolean | yes | Whether the indicator was marked processed |
| `investigation_id` | keyword | no | The Investigation the review opened. It joins to the close. Absent only when `check_failed` is true, because the review opens none when the indicator is not found |
| `proposal_id` | keyword | no | The coverage proposal the review asked about: an enable, install, confirm, report or create-rule proposal. It joins to `proposals_proposal_decided`, see [Proposal id](#proposal-id). Absent when the review made none, including when the entry gate ended it |

The review's free-text outputs (`check_error`, `creation_error`, `creation_skip_reason`, rule names) are reported only as the booleans above.

### `alertzero_rule_coverage_check_usage`
Emitted by a Rule Coverage review once its coverage check ran, right after `alertzero_rule_coverage_review_completed`. It reports what the check cost, so the `agent` and `fixed` review modes can be compared without the token usage setting. The step reports tokens per model step, not the number of model calls: the `ai.agent` step does not return that count.

| Field | Type | Required | Description |
|---|---|---|---|
| envelope | | | See [the envelope](../../telemetry/README.md#the-envelope) |
| `review_mode` | keyword | yes | `agent` (the check's agent searched with skills) or `fixed` (the workflow ran the searches and the agent judged the results) |
| `verdict` | keyword | yes | The coverage check's verdict, as in the review event |
| `check_input_tokens` | long | yes | Input tokens of the coverage check, summed over every model call of its agent round |
| `check_output_tokens` | long | yes | Output tokens of the coverage check |
| `check_cached_tokens` | long | yes | Input tokens of the coverage check that the provider read from its prompt cache |
| `search_terms_input_tokens` | long | yes | Input tokens of the call that picks the search terms. 0 in the `agent` mode |
| `search_terms_output_tokens` | long | yes | Output tokens of that call. 0 in the `agent` mode |
| `investigation_id` | keyword | no | The Investigation the review opened. It joins to the review event |
