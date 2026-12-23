# Context Engine Telemetry

The Context Engine plugin reports event-based telemetry (EBT) for Knowledge Indicator (KI) writes, verification runs, memory calls, recall calls, and AI index exports. `ContextEngineAnalyticsService` (`analytics_service.ts`) owns event type registration through `core.analytics.registerEventType` and all reporting.

A `context_engine` usage collector (`usage_collector.ts`) reports a daily snapshot of AI Indices and KI counts.

## Privacy rules

- KI free text is never reported. No `title`, `description`, `content`, `tags`, or `attributes` values appear in any payload.

- Memory events carry outcomes, the operation, error types, durations, and counts only. Memory content, attributes, event text, and user, session, memory, and AI index ids stay out of every payload. A list reports whether it was narrowed to one session, never which one.

- Recall events carry outcomes, error types, durations, estimated token counts, and candidate and result counts only. Query text, recalled content, attributes, and user, session, and AI index ids stay out of every payload.

- An export event carries the AI index id, the outcome, the error type, a duration, and counts of what was written. Nothing that was written, and no user id, is in it.

- Verifier failure `reason` strings echo query text and user data, so they appear only in the step output. Verifier ids are reported verbatim.

- AI index ids on KI and export events are reported verbatim.

- Failures carry the error type in `error_type`, never the error message.

- A reporting failure never fails or alters a write. Errors thrown while reporting are caught and logged at `debug`.

## Gating

All event reporting is gated on the `contextEngine:enabled` advanced setting. KI workflow steps fail before any write happens, so no event fires when the setting is off.

Memory calls report nothing while `contextEngine:enabled` is off, and `remember`, `save_event` and `listMemories` report nothing while `contextEngine:memoryEnabled` is off. A call that fails while reading those settings also reports nothing. A call rejected after those checks reports a `failure`.

Recall calls report nothing while `contextEngine:enabled` is off, and calls that include `session_events` or `session_memory` report nothing while `contextEngine:memoryEnabled` is off. AI-index-only recall calls still report while `contextEngine:memoryEnabled` is off. A recall call that fails while reading those settings reports nothing. A call rejected after those checks reports a `failure`.

Kibana stops analytics first when it shuts down, so a memory call or `remember` write that finishes after shutdown begins reports nothing. At most 50 writes are in flight per Kibana instance.

The export route answers 404 while `contextEngine:enabled` is off and reports nothing.

The usage collector runs regardless of the setting.

## Events

| Event type | Fired when |
|---|---|
| `context_engine_ki_create` | The `context-engine.createKi` workflow step indexes a KI document, or fails to. |
| `context_engine_ki_update` | The `context-engine.updateKi` workflow step or the internal PATCH KI route updates a KI document, or fails to. |
| `context_engine_ki_delete` | The `context-engine.deleteKi` workflow step, internal DELETE KI route or `_forget` attempts to soft-delete a KI. |
| `context_engine_ki_restore` | The internal POST KI restore route restores a soft-deleted KI document, or fails to. |
| `context_engine_ki_verification` | The `context-engine.verifyKi` step, or `context-engine.createKi` given `verifiers`, completes a verifier run, or fails to. |
| `context_engine_remember` | A `remember` call finishes its background write, fails it, or is rejected. |
| `context_engine_save_event` | A `saveEvents` call returns its results, or fails. |
| `context_engine_forget` | A `forget` call returns its results, or fails. |
| `context_engine_list_memories` | A `listMemories` call returns its memories, or fails. |
| `context_engine_ai_index_export` | The response of an AI index export ends or is cut short, or the export fails before it answers. |
| `context_engine_recall` | A `recall` call returns its results, or fails. |

KI write HTTP routes (PATCH update, DELETE soft-delete, POST restore) report through `withKiWriteTelemetry` like the workflow steps. ECS audit events in `server/audit/audit_events.ts` still record AI index and KI operations for security auditing. The export route reports `context_engine_ai_index_export`; the other AI index HTTP routes (query, describe, index management) are not covered by these EBT events.

A cancelled workflow run reports `outcome: aborted` instead of `failure`, keyed off the error itself (`RequestAbortedError`/`AbortError`) so a genuine error still reports as a failure even when the signal is already aborted. Aborted events carry no `error_type`.

## Event fields

### KI write events

| Field | Description |
|---|---|
| `ai_index_id` | The id of the AI index the KI write targets. |
| `managed` | Whether the AI index is managed (registered from code). The field is optional and omitted when the managed state is unknown, which is the case on some failures. |
| `outcome` | The write outcome: `success`, `failure`, or `aborted` when the run was cancelled. |
| `error_type` | On failure, the error name (for example `AiIndexNotFoundError`) or the workflow `ExecutionError` type (for example `PermissionError`, `NotFoundError`, `ValidationError`); anything else reports as `unknown`. |

### KI verification event

| Field | Description |
|---|---|
| `outcome` | The run outcome: `success` (verification completed, pass or fail), `failure` (the run errored), or `aborted` when the run was cancelled. |
| `passed` | Whether every applicable verifier passed. A throwing verifier counts as a failure. Present when the run completed. |
| `verifiers_run` | Number of verifiers that ran; `0` means the KI had nothing to verify, so those passes can be filtered out. Present when the run completed. |
| `failed_verifier_ids` | Distinct failing verifier ids: built-in ids verbatim (e.g. `esql-valid-syntax`), custom verifier workflows as `workflow:<workflow_id>` (e.g. `workflow:ki-has-title`). Present only when a completed run failed verification. |
| `failed_workflow_verifier_count` | Number of custom verifier workflows that failed. Present when at least one custom verifier failed. |
| `workflow_id` | The id of the workflow that ran this verification step. |
| `ai_index_id` | The AI index the KI belongs to, when provided by the caller. |
| `error_type` | As in KI write events. Present only on `failure`. |

### Memory events

The session memory client (`session_memory_client/client.ts`) reports one event per call that passes those checks, so the public `_remember`, `_save_event`, and `_forget` routes, the public memory list route, and the in-process Agent Builder tools and hooks are all counted.

All four events carry:

| Field | Description |
|---|---|
| `outcome` | `success` or `failure`. A `save_event` or `forget` call that returns per-item results is a `success`, whatever the items report. |
| `total_ms` | Milliseconds from the start of the call until its outcome was known. For `remember` this includes the background write, so it is longer than the time to the 202 response. |
| `error_type` | On failure, the error name (for example `Forbidden`, `NotFound`, `TooManyRequests`, `ResponseError`); anything else reports as `unknown`. |

`context_engine_remember` also carries:

| Field | Description |
|---|---|
| `operation` | What the call attempted: `create` for a new memory, `revise` when the caller passed the `id` of an existing one. |

`context_engine_save_event` also carries, on success:

| Field | Description |
|---|---|
| `events_saved` | Number of session events stored. |
| `events_failed` | Number of session events Elasticsearch rejected. |

`context_engine_forget` counts each distinct `(source, id)` once across session memories and KIs. On success it also carries:

| Field | Description |
|---|---|
| `memories_forgotten` | Number of items that returned `forgotten`. |
| `memories_already_forgotten` | Number of items that returned `already_forgotten`. |
| `memories_not_found` | Number of items that returned `not_found`. |
| `memories_failed` | Number of items that returned `failed`. |

`context_engine_list_memories` also carries:

| Field | Description |
|---|---|
| `session_scoped` | Whether the list was narrowed to one session. The session id is not reported. |
| `memories_returned` | Number of memories the list returned. Present on success. |
| `limit_reached` | Whether the list returned as many memories as one list can (1,000), so older ones may be left out. Present on success. |

### AI index export event

The export route (`routes/ai_index_export.ts`) answers before it has read the whole AI index, so the outcome of an export is only known when its response ends. `startExportTelemetry` (`export_telemetry.ts`) watches the response stream and reports one event per export: when the stream ends, when it is cut short, or when the export fails before the route answers.

| Field | Description |
|---|---|
| `ai_index_id` | The id of the AI index that was exported. |
| `managed` | Whether the AI index is managed (registered from code). Omitted when the export failed before its first read. |
| `outcome` | `success` when the whole file was sent. `failure` when the AI index could not be read, before the route answered or halfway through the file. `aborted` when the reader closed the response before the end, or the request was cancelled. |
| `total_ms` | Milliseconds from the start of the request until the response ended or was cut short. This includes the time the reader took to download the file. |
| `items_written` | Number of KIs written to the file. Present once the response started, so a cut export reports how far it got. |
| `bytes_written` | Number of compressed bytes written to the response. Present once the response started. |
| `error_type` | On failure, the error name (for example `AiIndexNotFoundError`, `AiIndexNotReadableError`, `ResponseError`); anything else reports as `unknown`. |

### Recall event

The recall client (`recall_client/client.ts`) reports one event per call that passes the settings checks, so the public `_recall` route and in-process callers are both counted.

| Field | Description |
|---|---|
| `outcome` | `success` or `failure`. |
| `total_ms` | Milliseconds from the start of the call until its outcome was known. |
| `error_type` | On failure, the error name (for example `Forbidden`, `ResponseError`, `AiIndexThrottledError`); anything else reports as `unknown`. |
| `tokens_returned` | Estimated tokens in the packed recall response (`0` when empty). Present on success. |
| `candidates_reranked` | Object of counts passed to the reranker: `total`, plus per-store objects `{ total }` under `session_events`, `session_memory`, and `ai_index` (all AI indices combined). Present on success. |
| `results_returned` | Object of counts returned after token-budget packing: `total`, plus per-store objects `{ total }` under `session_events`, `session_memory`, and `ai_index` (all AI indices combined). Present on success. |

## Testing events end to end

`test/scout_ebt_helpers` holds Scout API tests that call a route on a running Kibana and assert on the events the server reported. They run on the `ebt_helpers` Scout config set, which loads the `analytics_ftr_helpers` test plugin, so they only run against a locally started server. That config set does not turn Context Engine on: a suite sets `contextEngine:enabled` itself.

```bash
node scripts/scout run-tests --arch stateful --domain classic --testFiles x-pack/platform/plugins/shared/context_engine/test/scout_ebt_helpers/api/tests/route_telemetry.spec.ts
```

## Usage collector

The collector reads up to 10,000 entries from `.context-engine-ai-indices` across all spaces as the internal user.

- A managed entry's `dest` comes from its code registration.
- Each distinct `dest` is counted once.
- Index patterns are skipped, and a missing or unreadable `dest` counts 0 KIs.

KI counts use the latest revision of each KI, the same collapse the KI list applies.

| Field | Description |
|---|---|
| `ai_indices.user` | Number of user-created AI indices across all spaces. |
| `ai_indices.managed` | Number of managed AI index entries across all spaces, one per space the managed AI index is bootstrapped in. |
| `kis.user.active.total` / `kis.managed.active.total` | KIs whose lifecycle status is `active` or unset and whose `expires_at` is unset or in the future. KIs with status `verification_failed` are not counted. |
| `kis.user.expired.total` / `kis.managed.expired.total` | KIs that are not deleted and whose `expires_at` has passed. |
| `kis.user.deleted.total` / `kis.managed.deleted.total` | KIs whose lifecycle status is `deleted`. |
| `kis.<user\|managed>.<active\|expired\|deleted>.<max\|min\|avg>` | Spread of the matching count across that owner's dests. A dest that fails to count is left out. |

## Logs

- KI writes and write failures log at `debug` from the `plugins.contextEngine.context_steps` logger. Log lines carry the KI document id and the AI index id.

- Every verification run logs at `debug` from the same logger: a pass logs the verifier count, a failed verification logs the failing verifier ids, an errored or aborted run logs its outcome. Reasons appear only in the step output.

- Telemetry reporting failures, and usage collector failures to count KIs in a `dest`, log at `debug` from the `plugins.contextEngine.telemetry` logger.
