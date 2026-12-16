# `alertzero.resolveWorkerRunVerdict`

One policy for how a Worker run that waits on its work items ends.

A Worker that fans work out in `mode: settled` (generation batches, per-item analyses) treats a failed item as a gap, so the child workflow finishes `completed` even when every item failed. The Worker then looks healthy and the failed-scan callout, which lists **failed** executions, never names it. This step turns the item counts into the shared run outcome and a `should_fail` decision, so the Worker ends the run as failed when it should.

## Input

All counts and flags accept the text a `{{ }}` template renders, like the report step.

| Field | Meaning |
|---|---|
| `items_total` | Work items attempted and waited for. `0` when none was found. |
| `items_failed` | Items among them that failed or could not be started. |
| `results_produced` | Results produced from the items that succeeded (for example persisted attacks). |
| `source_read_failed` | The source of the items could not be read, so none could be found. |
| `fail_on_partial` | Also fail a run where only some items failed. Off by default. |
| `item_label` | Lowercase plural noun for the failure message, for example `generation batches`. |
| `where_to_look` | Where the Worker keeps its per-item errors, for the message ("See ... for the cause."). The failed Worker and runner executions carry only that message, so name the output or execution that holds the cause. Defaults to `the executions this run started`. |

## Output

| Field | Meaning |
|---|---|
| `run_outcome`, `degraded_reason` | The shared `WORKER_RUN_OUTCOMES` and `WORKER_DEGRADED_REASONS` values. Feed them to `worker_run_completed` so the telemetry and the status come from one decision. |
| `should_fail` | `true` when every item failed or the source was unreadable (and for a partial run when `fail_on_partial` is set). |
| `message` | Why the run should fail; empty otherwise. |

## Policy

First match wins: source unreadable → `failed_source_unavailable` (fails); no items → `empty_nothing_pending`; every item failed → `failed_all_items` (fails); some failed → `degraded_partial` (completed, unless `fail_on_partial`); results produced → `produced`; otherwise `empty_nothing_found`.

The engine has no partial status, so `degraded_partial` stays `completed` and shows up in telemetry. Failing a partial run puts the Worker on the failed-scan callout, which is noisy on large scans: opt in per Worker.

## Adopting it in a Worker

Resolve the verdict **after** the run has handed on what it produced, since `workflow.output` ends the run. `status` must be a literal, so failure and success are two output steps:

```yaml
- name: resolve_run_verdict
  type: alertzero.resolveWorkerRunVerdict
  on-failure:
    continue: true
  with:
    items_total: "${{ steps.run_generation.output.batches_total | default: 0 }}"
    items_failed: "${{ steps.run_generation.output.batches_failed | default: 0 }}"
    results_produced: "${{ steps.resolve_fanout.output.attack_count | default: 0 }}"
    item_label: generation batches
    where_to_look: the batch_errors output of the Attack Discovery Batched Generation execution

- name: report_worker_run_completed
  type: alertzero.reportWorkerOutcome
  on-failure:
    continue: true
  with:
    event: worker_run_completed
    # ...counts...
    degraded_reason: "{{ steps.resolve_run_verdict.output.degraded_reason }}"
    run_outcome: "{{ steps.resolve_run_verdict.output.run_outcome }}"

- name: emit_failed_result
  type: workflow.output
  if: "${{ steps.resolve_run_verdict.output.should_fail == true }}"
  status: failed
  with:
    message: "{{ steps.resolve_run_verdict.output.message }}"
    # ...the same outputs as emit_result...

- name: emit_result
  type: workflow.output
  status: completed
  # ...
```

The Attack Discovery runner (`attack_discovery_runner.yaml`) is the first adopter. Bump the managed workflow `version` when a Worker adopts it. A Worker whose items run detached (`workflow.executeAsync`) cannot use it, because the run does not learn the items' outcomes.
