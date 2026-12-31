# Agent Builder Telemetry

This document describes the telemetry payload reported by the Agent Builder collector and the
usage counters used to build parts of that payload.

## Snapshot telemetry

The collector registers a single snapshot payload named `agent_builder`. The payload shape is
defined in `telemetry_collector.ts` as `AgentBuilderTelemetry` and is assembled in the `fetch`
function. The telemetry document is written under the `agent-builder` root in the
`agent-builder-telemetry` index (time field: `timestamp`). Below is a field-by-field description
of what is reported and how it is calculated.

### Platform metadata fields

In addition to the `agent-builder.*` payload, Kibana attaches standard metadata fields to the
telemetry document. These are not computed by the Agent Builder collector, but by the telemetry
pipeline. They include:
- Cluster and version metadata: `cluster_uuid`, `cluster-name`, `version`, `version-major-minor`.
- Cloud metadata: `cloud.*` (account ID, trial status, deployment flags, kbn UUID).
- ECE metadata: `ece.*` (account ID, kbn UUID).
- License metadata: `license.*` (UID, type, status, issue/start/expiry dates, max nodes/RUs).
- Serverless metadata: `serverless.*` (project ID, type, tier).

### custom_tools
- `custom_tools.total`
  - What it is: Total number of user-created tools (excluding built-in tools).
  - How we count: ES aggregation on the tools system index, filtering out `type: builtin`, then
    summing bucket doc counts. 
- `custom_tools.by_type[]`
  - What it is: Breakdown of custom tools by `type` (e.g., `esql`, `index_search`, `workflow`).
  - How we count: ES terms aggregation on `type`, excluding `builtin`.

### custom_agents
- `custom_agents.total`
  - What it is: Total number of custom agents created.
  - How we count: ES `count` on the agents system index.

### skills
- `skills.total`
  - What it is: Total number of persisted skills (custom + plugin-bundled).
  - How we count: ES `hits.total` on the skills system index.
- `skills.custom`
  - What it is: Number of user-created custom skills.
  - How we count: ES filter aggregation on skills without a `plugin_id` field.
- `skills.plugin`
  - What it is: Number of plugin-bundled skills.
  - How we count: ES filter aggregation on skills with a `plugin_id` field.

### plugins
- `plugins.total`
  - What it is: Total number of installed plugins.
  - How we count: ES `count` on the plugins system index.

### skill_invocations
- `skill_invocations.total`
  - What it is: Total skill invocations across all origins.
  - How we count: Sum of per-origin usage counters (see usage counters section).
- `skill_invocations.by_origin.builtin|custom|plugin`
  - What it is: Skill invocations grouped by origin.
  - How we count: Individual usage counters per origin.

### plugin_imports
- `plugin_imports.total`
  - What it is: Total plugin imports across all source types.
  - How we count: Sum of per-source usage counters (see usage counters section).
- `plugin_imports.by_source.url|upload`
  - What it is: Plugin imports grouped by source type.
  - How we count: Individual usage counters per source type.

### conversations

All-time conversation metrics (no date filter).

- `conversations.total`
  - What it is: Total number of conversations.
  - How we count: ES `hits.total` (with `track_total_hits: true`) on the conversations index.
- `conversations.rounds_distribution[]`
  - What it is: Distribution of conversations by number of rounds.
  - How we count: ES scripted terms aggregation using `conversation_rounds` (or `rounds` fallback)
    and bucket labels `0`, `1-5`, `6-10`, `11-20`, `21-50`, `51+`. A thread that was opened and
    never used has no rounds of its own, so it lands in `0`.
- `conversations.total_rounds`
  - What it is: Exact total number of rounds across all conversations.
  - How we count: ES scripted sum aggregation that counts the actual size of each conversation's
    `conversation_rounds` (or `rounds`) array.
- `conversations.avg_rounds_per_conversation`
  - What it is: Average rounds per conversation.
  - How we count: `total_rounds / total`, rounded to two decimals.
- `conversations.tokens_used`
  - What it is: Total tokens used across all conversation rounds (input + output).
  - How we count: Sum of `tokens_input` and `tokens_output`.
- `conversations.tokens_input`
  - What it is: Total input tokens across all conversation rounds.
  - How we count: ES scripted sum aggregation over `conversation_rounds[*].model_usage.input_tokens`.
- `conversations.tokens_output`
  - What it is: Total output tokens across all conversation rounds.
  - How we count: ES scripted sum aggregation over `conversation_rounds[*].model_usage.output_tokens`.
- `conversations.average_tokens_per_conversation`
  - What it is: Average tokens per conversation.
  - How we count: `tokens_used / total`, rounded to two decimals.

### daily

Same structure as `conversations` above, but filtered to the last 24 hours using a
`created_at >= now-24h` range filter. All fields (`total`, `total_rounds`, `tokens_used`,
`tokens_input`, `tokens_output`, `rounds_distribution`, etc.) are computed identically but
only over conversations created in the last day.

### threads

Thread usage, read from the conversations index. A thread is a conversation whose
`parent_conversation.relation` is `thread`.

- `threads.all_time.total`
  - What it is: Number of threads.
  - How we count: Document count of the thread filter.
- `threads.all_time.parents_with_threads`
  - What it is: Number of conversations with at least one thread.
  - How we count: Number of distinct `parent_conversation.id` values among the threads, from a
    paged composite aggregation.
- `threads.all_time.threads_per_parent[]`
  - What it is: Distribution of those parents by how many threads they have.
  - How we count: The same composite aggregation, bucketed as `1`, `2-3`, `4-10` and `11+`. All
    four buckets are always reported.
- `threads.all_time.parents_truncated`
  - What it is: Whether the two parent fields above are incomplete.
  - How we count: One collection reads at most 100,000 parents. `true` when there were more, so
    `parents_with_threads` and `threads_per_parent[]` undercount. `total` and `total_rounds` are
    never truncated. If the search for parents fails, the two parent fields report zero and the
    other thread fields keep their values.
- `threads.all_time.total_rounds`
  - What it is: Rounds run inside threads.
  - How we count: ES scripted sum over the threads, in the same query as `conversations`. A thread
    stores the rounds it copied from its parent, so only rounds whose `started_at` is not before
    the thread's `created_at` count.
- `threads.all_time.share_of_all_rounds`
  - What it is: Rounds run inside threads as a share of all rounds, from 0 to 1.
  - How we count: `threads.all_time.total_rounds / conversations.total_rounds`, rounded to four
    decimals. Copied rounds are left out of both sides.
- `threads.daily.*`
  - Same fields, over the conversations created in the last 24 hours.

`conversations` and `daily` above count a thread as a conversation, with only the rounds that ran
in it. The rounds it copied from its parent are left out of the round counts, the token sums and the
round-level metrics below, so no round is counted twice.

### tokens_by_model[]
- `tokens_by_model[].model`
  - What it is: LLM model identifier.
- `tokens_by_model[].total_tokens`
  - What it is: Total input + output tokens consumed by that model.
  - How we count: ES nested terms aggregation on model with sum of input and output tokens.
- `tokens_by_model[].avg_tokens_per_round`
  - What it is: Average tokens per round for that model.
  - How we count: `total_tokens / sample_count`, rounded to two decimals.
- `tokens_by_model[].sample_count`
  - What it is: Number of rounds that contributed to the model bucket.

### query_to_result_time
- `query_to_result_time.p50|p75|p90|p95|p99|mean`
  - What it is: Percentiles and mean of query-to-result latency.
  - How we count: Computed from the conversations index using nested percentiles/avg on
    `conversation_rounds.time_to_last_token`. This represents the end-to-end time to last token
    for completed rounds.

### query_to_result_time_by_model[]
- `query_to_result_time_by_model[].model`
  - What it is: LLM model identifier.
- `query_to_result_time_by_model[].p50|p75|p90|p95|p99|mean|total_samples|sample_count`
  - What it is: TTLT percentiles/mean and sample counts per model.
  - How we count: ES nested terms aggregation on model with percentiles/avg/count of
    `conversation_rounds.time_to_last_token`.

### query_to_result_time_by_agent_type[]
- `query_to_result_time_by_agent_type[].agent_id`
  - What it is: Agent identifier stored on the conversation.
- `query_to_result_time_by_agent_type[].p50|p75|p90|p95|p99|mean|total_samples|sample_count`
  - What it is: Per-agent TTLT percentiles/mean with sample counts.
  - How we count: ES terms aggregation on `agent_id`, then nested percentiles/avg/count over
    `conversation_rounds.time_to_last_token`.

### time_to_first_token
- `time_to_first_token.p50|p75|p90|p95|p99|mean|total_samples`
  - What it is: TTFT percentiles/mean and sample count.
  - How we count: ES nested aggregation on `conversation_rounds.time_to_first_token`.

### tool_calls
- `tool_calls.total`
  - What it is: Total tool calls across all sources.
  - How we count: Sum of per-source usage counters (see usage counters section).
- `tool_calls.by_source.default_agent|custom_agent|mcp|api|a2a`
  - What it is: Tool calls grouped by origin.
  - How we count: Individual usage counters per source.

### tool_calls_by_model[]
- `tool_calls_by_model[].model`
  - What it is: LLM model identifier from each round.
- `tool_calls_by_model[].count`
  - What it is: Total number of tool-call steps for that model across all rounds.
  - How we count: ES scripted metric that iterates each round and counts steps where
    `step.type == 'tool_call'`, then aggregates per model.

### llm_usage
- `llm_usage.by_provider[]`
  - What it is: Count of LLM invocations per provider.
  - How we count: Usage counters named `agent_builder_llm_provider_{provider}`.
    Provider names are sanitized for counter safety.
- `llm_usage.by_model[]`
  - What it is: Count of LLM invocations per model.
  - How we count: Usage counters named `agent_builder_llm_model_{model}`.
    Model names are sanitized for counter safety.

### errors
- `errors.total`
  - What it is: Total errors surfaced to users.
  - How we count: Usage counter `agent_builder_error_total`.
- `errors.total_conversations_with_errors`
  - What it is: Count of unique conversations that experienced an error.
  - How we count: Usage counter `agent_builder_error_conversations_with_errors`.
- `errors.avg_errors_per_conversation`
  - What it is: Average number of errors per conversation that had at least one error.
  - How we count: `errors.total / errors.total_conversations_with_errors` (0 if none).
- `errors.by_type[]`
  - What it is: Error counts grouped by normalized error type/code.
  - How we count: Usage counters prefixed with `agent_builder_error_by_type_`.

## EBT (Event-Based Telemetry) events

The Agent Builder emits server-side EBT events via `AnalyticsService`. The document read
event and the browser file upload events below say where they are sent from. All IDs that could
contain user-generated content are normalized before reporting (SHA-256 prefix hashing) to
protect privacy. Built-in identifiers are kept as-is.

### `agent_builder_agent_created`

Fired when a custom agent is created.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `tool_ids` | keyword[] | yes | Deduplicated, normalized tool IDs included in the agent's tool selection. |

### `agent_builder_agent_updated`

Fired when a custom agent is updated.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `tool_ids` | keyword[] | yes | Deduplicated, normalized tool IDs after the update. |

### `agent_builder_tool_created`

Fired when a custom tool is created.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `tool_id` | keyword | yes | Normalized tool ID. |
| `tool_type` | keyword | yes | Tool type (e.g. `esql`, `index_search`, `workflow`). |

### `agent_builder_round_complete`

Fired once per conversation round, on the execution that ends it. A round paused for human input
emits this only when it is finally answered, and the values are the round's totals across every
execution. For per-execution figures, and for pauses that were never resumed, see
`agent_builder_execution_complete`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `attachments` | keyword[] | no | Attachment types (e.g. `file`, `screenshot`), if any. |
| `conversation_id` | keyword | no | Conversation ID. |
| `conversation_kind` | keyword | yes | `thread` when the round ran in a thread, `parent` otherwise. See [Conversation kind](#conversation-kind). |
| `parent_conversation_id` | keyword | no | The conversation the thread was started from. Set only when `conversation_kind` is `thread`. |
| `execution_id` | keyword | no | Agent run ID for the converse call. Not the timeline execution ID: identify an execution as `round_id` + `execution_index`. |
| `origin` | keyword | no | External system the conversation came from. See [Conversation origin](#conversation-origin). |
| `input_tokens` | integer | yes | Input tokens consumed in this round. |
| `cached_input_tokens` | integer | no | Input tokens served from cache in this round (subset of `input_tokens`), when reported by the provider. |
| `reasoning_tokens` | integer | no | Reasoning (thinking) tokens in this round (subset of `output_tokens`), when reported by the provider. |
| `models` | keyword[] | no | Distinct models that served the LLM calls of this round, when the per-model breakdown is available. |
| `models_count` | integer | no | Number of distinct models in `models`, not of connectors: connectors serving the same model count once. |
| `llm_calls` | integer | yes | Number of LLM calls made during the round. |
| `message_length` | integer | yes | Character length of the user's input message. |
| `model` | keyword | no | LLM model identifier. |
| `model_provider` | keyword | no | LLM provider identifier. |
| `output_tokens` | integer | yes | Output tokens produced in this round. |
| `round_id` | keyword | yes | Unique round identifier. |
| `round_status` | keyword | yes | Final status of the round. |
| `response_length` | integer | yes | Character length of the assistant's response. |
| `round_number` | integer | yes | 1-based round index within the conversation. |
| `started_at` | date | yes | Timestamp when the round started. |
| `time_to_first_token` | integer | yes | Milliseconds to first token. |
| `time_to_last_token` | integer | yes | Milliseconds to last token (end-to-end latency). |
| `tool_calls` | integer | yes | Total number of tool-call steps in this round. |
| `tool_call_errors` | integer | yes | Number of tool calls where all results were errors. |
| `tools_invoked` | keyword[] | yes | Normalized tool IDs invoked (may contain duplicates for per-tool counts). |
| `workflow_execution_id` | keyword | no | The workflow execution whose `ai.agent` step started the round. See [Round attribution](#round-attribution). |

### `agent_builder_execution_complete`

Fired once per **execution**. A round normally has one; a round paused for human input has one for
the pause and one for each resume, each carrying only its own usage and latency.

Use this event, not `agent_builder_round_complete`, for anything about human-in-the-loop: pause
rates, how long people take to answer, and whether they accept or decline. Note that the
browser-side `agent_builder_hitl_prompt_shown` and `agent_builder_hitl_question_answered` events
cover a different population: they are UI-only, and only for `ask_user_question`.

An execution with `outcome: prompt_requested` and no `agent_builder_round_complete` for the same
`round_id` is a pause that was never resumed.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `attachments` | keyword[] | no | Attachment types on the round's input, if any. |
| `conversation_id` | keyword | no | Conversation ID. |
| `conversation_kind` | keyword | yes | `thread` when the round ran in a thread, `parent` otherwise. See [Conversation kind](#conversation-kind). |
| `parent_conversation_id` | keyword | no | The conversation the thread was started from. Set only when `conversation_kind` is `thread`. |
| `execution_id` | keyword | no | Agent run ID for the converse call. Not the timeline execution ID. |
| `round_id` | keyword | yes | Round this execution belongs to. |
| `round_number` | integer | yes | 1-based round index within the conversation. |
| `execution_index` | integer | yes | 0 for the initial run, k for the k-th resume. |
| `trigger` | keyword | yes | `user_message` or `prompt_response`. |
| `outcome` | keyword | yes | `responded` if it ended the round, `prompt_requested` if it paused. |
| `input_tokens` | integer | yes | Input tokens consumed by this execution alone. |
| `cached_input_tokens` | integer | no | Cache reads, a subset of `input_tokens`. |
| `reasoning_tokens` | integer | no | Reasoning (thinking) tokens, a subset of `output_tokens`. |
| `models` | keyword[] | no | Distinct models that served this execution's LLM calls. |
| `models_count` | integer | no | Number of distinct models in `models`, not of connectors: connectors serving the same model count once. |
| `output_tokens` | integer | yes | Output tokens produced by this execution alone. |
| `llm_calls` | integer | yes | LLM calls made by this execution alone. |
| `model` | keyword | no | LLM model identifier. |
| `model_provider` | keyword | no | LLM provider identifier. |
| `started_at` | date | yes | When this execution started. |
| `time_to_first_token` | integer | yes | Milliseconds to first token, for this execution. |
| `time_to_last_token` | integer | yes | Milliseconds to last token, for this execution. |
| `tool_calls` | integer | yes | Tool-call steps in this execution. |
| `tool_call_errors` | integer | yes | Tool calls where every result was an error. |
| `tools_invoked` | keyword[] | yes | Normalized tool IDs, duplicated once per call. |
| `message_length` | integer | yes | Length of the round's user message, repeated on every execution since a resume has none of its own. |
| `response_length` | integer | yes | Length of this execution's response; 0 when it paused. |
| `prompt_count` | integer | no | Prompts this execution paused on. |
| `prompt_types` | keyword[] | no | `confirmation`, `authorization` or `ask_user_question`. |
| `prompt_response_types` | keyword[] | no | Types of the prompts this execution was resumed with. |
| `prompt_response_outcomes` | keyword[] | no | `accepted`, `declined`, `authorized`, `authorization_declined`, `answered` or `skipped`, index-aligned with `prompt_response_types`. |
| `human_latency_ms` | integer | no | Time from the pause to this resume. Absent on the initial execution, and on legacy conversations whose timeline timestamps are derived rather than measured. |

### `agent_builder_round_error`

Fired when a round fails with an unrecoverable error.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `conversation_id` | keyword | no | Conversation ID. |
| `execution_id` | keyword | no | Agent execution ID. |
| `origin` | keyword | no | External system the conversation came from. See [Conversation origin](#conversation-origin). |
| `round_id` | keyword | no | Round ID, if available. |
| `model_provider` | keyword | no | LLM provider identifier. |
| `error_type` | keyword | yes | Sanitized/normalized error type or code. |
| `error_message` | keyword | yes | Error message (truncated to 500 chars). |
| `workflow_execution_id` | keyword | no | The workflow execution whose `ai.agent` step started the round. See [Round attribution](#round-attribution). |

### `agent_builder_tool_call_success`

Fired after a tool call completes successfully.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `tool_id` | keyword | yes | Normalized tool ID. |
| `tool_call_id` | keyword | yes | Unique tool call identifier. |
| `source` | keyword | yes | Where the tool call itself came from (e.g. `agent`, `user`, `mcp`). Distinct from `origin`. |
| `agent_id` | keyword | no | Normalized agent ID. |
| `conversation_id` | keyword | no | Conversation ID. |
| `execution_id` | keyword | no | Agent execution ID. |
| `origin` | keyword | no | External system the conversation came from. See [Conversation origin](#conversation-origin). |
| `model` | keyword | no | LLM model that requested the tool call. |
| `result_types` | keyword[] | yes | Types of result entries returned by the tool. |
| `result_bytes` | long | no | Serialized size of the results the tool returned, before the storage limit. Absent for direct calls from MCP or HTTP API clients and for calls made by another tool, whose results are not stored. |
| `result_truncated` | boolean | no | Whether the results exceeded the storage limit (`MAX_TOOL_RESULT_BYTES`) and were truncated. Absent in the same cases as `result_bytes`. |
| `duration_ms` | integer | yes | Tool execution time in milliseconds. |

### `agent_builder_tool_call_error`

Fired when a tool call fails.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `tool_id` | keyword | yes | Normalized tool ID. |
| `tool_call_id` | keyword | yes | Unique tool call identifier. |
| `source` | keyword | yes | Where the tool call itself came from. Distinct from `origin`. |
| `agent_id` | keyword | no | Normalized agent ID. |
| `conversation_id` | keyword | no | Conversation ID. |
| `execution_id` | keyword | no | Agent execution ID. |
| `origin` | keyword | no | External system the conversation came from. See [Conversation origin](#conversation-origin). |
| `model` | keyword | no | LLM model that requested the tool call. |
| `error_type` | keyword | yes | Sanitized/normalized error type or code. |
| `error_message` | keyword | yes | Error message (truncated to 500 chars). |
| `duration_ms` | integer | yes | Tool execution time in milliseconds. |

### `agent_builder_conversation_snapshot`

Fired once per **execution** of a stored conversation, after its terminal write has landed: when
the round completes, pauses, resumes, fails or is aborted. It describes the conversation as it is
then stored, with counts and sizes only, never content. Unlike `agent_builder_execution_complete`,
it is also sent for failed and aborted executions.

A size is the UTF-8 length of that part of the conversation serialized as JSON. The stored document
is somewhat larger, because `conversation_rounds` holds tool results as JSON strings, which escapes
them a second time. Kibana also logs a warning when `total_bytes` exceeds
`CONVERSATION_SIZE_WARNING_BYTES`.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `agent_id` | keyword | yes | Normalized agent ID. |
| `conversation_id` | keyword | yes | Conversation ID. |
| `conversation_kind` | keyword | yes | `thread` when the conversation is a thread, `parent` otherwise. See [Conversation kind](#conversation-kind). |
| `parent_conversation_id` | keyword | no | The conversation the thread was started from. Set only when `conversation_kind` is `thread`. |
| `execution_id` | keyword | yes | Agent execution ID. Joins to `agent_builder_tool_call_success` for the size of each tool result. |
| `outcome` | keyword | yes | How the execution ended: `responded`, `prompt_requested` (paused for human input), `failed` or `aborted`. |
| `round_count` | integer | yes | Number of rounds in the conversation. |
| `event_count` | integer | yes | Number of timeline events. They are stored as nested objects, which Elasticsearch limits to 10,000 per document by default. |
| `attachment_version_count` | integer | yes | Number of stored attachment versions, across all attachments. |
| `tool_call_count` | integer | yes | Number of tool calls in the rounds. |
| `truncated_tool_result_count` | integer | yes | Number of tool calls whose stored results were cut by the storage limit (`MAX_TOOL_RESULT_BYTES`). |
| `tool_results_bytes` | long | yes | Size of the tool results in the rounds. Part of `rounds_bytes`. |
| `max_tool_result_bytes` | long | yes | Size of the results of the largest tool call. |
| `rounds_bytes` | long | yes | Size of the rounds. |
| `events_bytes` | long | yes | Size of the timeline events. |
| `attachments_bytes` | long | yes | Size of the attachments, all versions included. |
| `state_bytes` | long | yes | Size of the conversation state. |
| `total_bytes` | long | yes | Sum of the four sizes above. |

### `agent_builder_conversation_fields_changed`

Fired once per **write that changed at least one template field** the conversation's template opts
in with `report_changes` (see [Reporting template field changes](#reporting-template-field-changes)).
One event covers every opted-in field the write changed: closing an Investigation with a reason
sends one event listing `status` and `close_reason`, so a close and its reason stay paired.

It is sent from the conversation client after the write has landed, on create and on every write
the `ai.conversation.updated` workflow trigger also describes (`patchMetadata`, `update`,
`applyTemplate` and the rest), for every writer: an agent through its tools, a workflow step, an
HTTP route, or another plugin through the server API. It doesn't depend on that trigger's
per-template opt-in. A write that leaves every opted-in field as it was sends nothing. A failure
to describe or report the changes is logged and never fails the write.

Only SELECT fields can opt in, and the values sent are the field's `options`. A stored value that
isn't one of them is reported as `unrecognized` (not `other`, which templates use as a real
option). Templates are registered by plugins in code, so the template id, the field names and the
values are fixed strings, never customer content.

`changed_fields` is a record of field name to `true` (for example
`{ "status": true, "close_reason": true }`), so a dashboard can filter on
`changed_fields.close_reason: true`. EBT has no typed map, so it is declared `pass_through` and
isn't schema-validated; `describeConversationFieldsChanged` builds it from the same changes as
`changes`, and its tests are the control. A field that opts in can't have a dot in its name
(template validation rejects it), so each key stays one field on the telemetry cluster. `changes`
is a schema-validated array.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `conversation_id` | keyword | yes | The conversation whose fields changed. Usually a random UUID, but a caller may supply its own. |
| `template_id` | keyword | yes | The template that declares the fields. |
| `source` | keyword | yes | `execution`, `workflow`, `http_api` or `server_api`: the same value the `ai.conversation.updated` workflow trigger reports. |
| `change_kind` | keyword | yes | `created` when the write created the conversation, otherwise `updated`. |
| `changed_fields` | record (pass_through) | yes | The fields the write changed, as field name to `true`. The same fields as `changes`, for filtering without unnesting. |
| `changes` | object[] | yes | One entry per changed field, in the template's declaration order: `field` (keyword, required), `previous_value` and `next_value` (keyword, optional). |
| `changes.previous_value` | keyword | no | The value before the write. Absent when the write created the conversation, when it applied the template (values stored under another template aren't values of this one), or when the field had no value. |
| `changes.next_value` | keyword | no | The value after the write. Absent when the write cleared the field. |

What it doesn't report: who made the change (only how it reached storage), fields the template
doesn't opt in, non-SELECT fields, and a value written again unchanged. A select field can't be
cleared through `patchMetadata`, so a reopened Investigation keeps its last close reason, and a
reopen lists only `status`.

### Reporting template field changes

A template owner opts a field in by setting `report_changes: true` on its definition:

```ts
status: {
  input_type: 'SELECT',
  options: ['open', 'closed'],
  report_changes: true,
},
```

- `report_changes` is only allowed on `SELECT` fields. Registering a template that sets it on any
  other input type fails validation (`validateTemplateDefinition`), so free text can't be
  reported by mistake.
- The field's name can't contain a dot, because it is reported as a key of `changed_fields`.
- Choose fields whose options are worth counting over time, such as a lifecycle status or a close
  reason. Each write that changes one sends an event, so prefer fields that change a few times in a
  conversation's life.
- The built-in `investigation` and `escalation` templates report `status` and `close_reason`
  (`agent_builder_platform/server/conversation_templates`).

### Conversation origin

`agent_builder_round_complete`, `agent_builder_round_error`, `agent_builder_tool_call_success`
and `agent_builder_tool_call_error` carry an optional `origin` field naming the external system
that initiated the conversation. It mirrors `ConversationOriginType`, so `slack` is currently the
only value.

`origin` is **omitted entirely** when the round is not attributed to an external system. Rounds
started from the Agent Builder UI or a direct call to the converse API carry no `origin`, and
neither do rounds and tool calls from sub-agent runs, since a sub-agent opens its own execution
without inheriting the parent's origin.

### Round attribution

`agent_builder_round_complete` and `agent_builder_round_error` carry an optional
`workflow_execution_id`: for a round started by a workflow `ai.agent` step, the ID of that workflow
execution, the same engine-generated ID the workflows engine reports as `workflowExecutionId`. It
joins a round to the workflow run that started it, so a run's agent work (LLM calls, model, tool
calls, round errors) can be counted per run; the engine already reports the run's token totals.

- The `ai.agent` step passes it as the `workflowExecutionId` execution parameter for every round,
  whether or not it sets `plugin-id`. No route accepts it.
- A persistent sub-agent that such a round creates, or sends a message to, inherits it, so its
  rounds join to the same run. Standalone sub-agent runs inherit it too, but report no round
  events.
- Rounds from the Agent Builder UI and the converse and chat APIs carry none.

`agent_builder_execution_complete` and tool-call events don't carry it.

The same id is the one source of the workflow run for EIS too: every LLM call of such an execution
sends it to EIS as the `interactionId` connector telemetry field (the
`X-Elastic-Inference-Interaction-Id` header), so EIS usage joins to the same run. Only the main
agent's loop sends it, the same calls that carry the trace, user and space ids: the sub-agents it
spawns (persistent or standalone) don't. An `interactionId` the caller set itself is kept. Only EIS
inference endpoints get this header; other connectors receive only `pluginId` and `aggregateBy`.

What it doesn't attribute:

- The id is the workflow execution whose step ran the agent, not the root of a chain of workflows;
  join through the engine's run events to reach the root.
- Standalone sub-agent runs report no round events, so their work isn't counted per run.
- Sub-agents' EIS calls carry no `interactionId`, so EIS usage grouped by run counts only the
  main agent's calls.
- A run that fails while it is being set up (for example, its connector can't be resolved) reports
  no `agent_builder_round_error`, with or without the id.

### Conversation kind

`agent_builder_round_complete` and `agent_builder_execution_complete` carry `conversation_kind`.
It is `thread` for a round that ran in a thread and `parent` for every other round, so each
per-round number (tokens, tool calls, latency, status) splits into threads and the rest.

- `parent_conversation_id` is set only on thread rounds. Use it to join a thread's rounds to the
  rounds of the conversation it was started from.
- A sub-agent conversation also has a parent, but it is not a thread. Its rounds report `parent`
  and no `parent_conversation_id`.
- `round_number` of a thread round counts the rounds the thread copied from its parent. The first
  round run in a thread that copied two rounds reports `3`.

### `agent_builder_thread_created`

Fired once per thread, after the thread is stored and recorded on its parent. A thread that could
not be recorded on its parent is deleted and reports nothing. The event is sent from the
conversation client, so it covers the UI and the `ai.conversation.create_thread` workflow step.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `thread_id` | keyword | yes | Conversation ID of the new thread. |
| `parent_conversation_id` | keyword | yes | The conversation the thread was started from. |
| `agent_id` | keyword | yes | Normalized agent ID. |
| `entry_point` | keyword | yes | `message` for the thread action on a message, `command` for `/thread`, `api` for anything else such as the workflow step. The browser sends the first two in the `entry_point` field of the create request. |
| `cut_round_number` | integer | yes | Number of rounds the thread copied from its parent. |

Creating a thread never starts a run. The browser sends the text of `/thread <text>` as a normal
message afterwards, so a thread that was used shows up as `agent_builder_round_complete` events
with `conversation_kind: thread`.

### Thread clicks (browser)

The thread controls report through `agent_builder_ui_click`. The actions are in
`AGENT_BUILDER_UI_EBT.action.threads`. None is reported while `agentBuilder:threads` is off, since
none of the controls render.

| `ebt_action` | `ebt_element` | `element_kind` | `ebt_detail` | When |
|--------------|---------------|----------------|--------------|------|
| `thread_open_from_message` | `agentBuilder.pageContent` | `button` | `agent_message` | The thread action on an agent response. |
| `thread_open_from_command` | `agentBuilder.pageContent` | `other` | `with_text` or `without_text` | `/thread` is submitted. |
| `thread_go_to_parent` | `agentBuilder.pageContent` | `link` | | The back target in the thread header. |
| `thread_go_to_thread` | `agentBuilder.pageContent` | `link` | | The thread link on the `thread_created` card in the parent. |
| `thread_sidebar_open` | `agentBuilder.sidebar` | `link` | | A nested thread row in the sidebar. |

### Skill CRUD events

Skill create/update/delete events fire on skill CRUD via the public API. Created and Updated
include `tool_ids`; Deleted does not.

| Event type | Constant |
|------------|----------|
| `agent_builder_skill_created` | `AGENT_BUILDER_EVENT_TYPES.SkillCreated` |
| `agent_builder_skill_updated` | `AGENT_BUILDER_EVENT_TYPES.SkillUpdated` |
| `agent_builder_skill_deleted` | `AGENT_BUILDER_EVENT_TYPES.SkillDeleted` |

| Field | Type | Required | Events | Description |
|-------|------|----------|--------|-------------|
| `skill_id` | keyword | yes | all | Normalized skill ID. Custom → `custom-<hash>`, plugin-bundled → `plugin-<plugin_hash>-<skill_hash>`. |
| `origin` | keyword | no | all | `custom` (direct API) or `plugin` (plugin-bundled). |
| `tool_ids` | keyword[] | yes | created, updated | Deduplicated, normalized tool IDs included in the skill after create/update. |

### `agent_builder_skill_invoked`

Fired when the agent reads a skill file and its tools are dynamically loaded into the tool
manager (`loadSkillToolsAfterRead` hook).

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `skill_id` | keyword | yes | Normalized skill ID. Built-ins keep original ID; custom → `custom-<hash>`; plugin → `plugin-<plugin_hash>-<skill_hash>`. |
| `origin` | keyword | yes | `builtin`, `custom`, or `plugin`. |
| `solution_area` | keyword | yes | `security`, `observability`, `search`, `platform`, `custom`, `plugin`, or `unknown`. Derived from `basePath` for built-ins. |
| `plugin_id` | keyword | no | Normalized plugin ID (`custom-<hash>`). Present when `origin` is `plugin`. |
| `agent_id` | keyword | no | Normalized agent ID from the run context. |
| `conversation_id` | keyword | no | Conversation ID. |
| `execution_id` | keyword | no | Agent execution ID. |
| `tool_count` | integer | yes | Number of tools (inline + registry) registered by this skill load. |

### `agent_builder_plugin_imported`

Fired after a successful plugin install (URL or file upload).

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `plugin_id` | keyword | yes | Normalized plugin ID (`custom-<hash>`). Falls back to `unknown` if empty. |
| `source_type` | keyword | yes | `url` or `upload`. |
| `skill_count` | integer | yes | Number of skills bundled with the imported plugin. |

### `agent_builder_document_read`

Fired once per PDF read when a message with a PDF is sent, for success and for every read
error. Reported by the `agentBuilderPlatform` plugin, which reads the PDF; this plugin registers
the event type. Also fired with `not_available` when the deployment has no document reader.
Other errors before the read starts (file too big, damaged file) and reads the user stopped send
no event.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `outcome` | keyword | yes | `success`, `not_available` (no document reader on this deployment), `no_text` (the read worked but found no text, for example a scanned PDF), `extraction_failed`, `timeout`, or `text_too_long`. |
| `mime_type` | keyword | yes | e.g. `application/pdf`. |
| `file_size` | long | yes | Size of the file in bytes. |
| `duration_ms` | long | no | Time of the text extraction call. Absent when the reader was not called (most `not_available` events). |
| `text_length` | long | yes | Length of the extracted text. `0` for `not_available`, `no_text`, `extraction_failed` and `timeout`. For `text_too_long`, the real length. |

### File upload events (browser)

Sent from the chat input for images, PDFs and text files. No event carries the file name or
its content.

| Event | Fields | When |
|-------|--------|------|
| `agent_builder_file_added` | `mime_type`, `file_size` | A file is added to the message (paste, drop or file picker). |
| `agent_builder_file_upload_finished` | `outcome` (`success`, `failed`, `cancelled`), `mime_type`, `file_size`, `reason` (`upload_error`, `invalid_content`, `text_too_long`; only for `failed`) | Once per `file_added`: the upload (image, PDF) or the read (text file) ended. `cancelled`: the user removed the file or left the conversation. |
| `agent_builder_file_rejected` | `reason` (`invalid_type`, `too_large`, `too_many`, `text_too_long`, `agent_running`, `model_unsupported`), `mime_type`, `file_size` | A file is refused before it is added. `agent_running`: the file was pasted, dropped or picked while the agent answers; one event per attempt, for its first file. `model_unsupported`: an image was pasted, dropped or picked while the model in use cannot read images. |

These events replace `agent_builder_image_upload_succeeded` and
`agent_builder_image_upload_rejected`, which are no longer sent. For images, filter on an
`image/*` `mime_type`. Older Kibana versions still send the old events, so split image charts by
Kibana version. In the old `agent_builder_image_upload_rejected`, `invalid_type` also counts
other unsupported files (for example a `.docx`).

### ID normalization scheme

| Entity | Built-in | Custom | Plugin-backed |
|--------|----------|--------|---------------|
| Agent ID | original ID | `custom-<sha256[0:16]>` | — |
| Tool ID | original ID | `custom-<sha256[0:16]>` | — |
| Skill ID | original ID (readonly) | `custom-<sha256[0:16]>` | `plugin-<plugin_sha256[0:16]>-<skill_sha256[0:16]>` |
| Plugin ID | — | — | `custom-<sha256[0:16]>` |

All hashes use SHA-256 truncated to the first 16 hex characters. Implementation is in
`telemetry/utils.ts`.

## Usage counters

All usage counters are stored under the domain `agent_builder` using the Usage Counters
service. Counters are persisted as daily saved objects (`usage-counter`) with a retention
period configured by Kibana (defaults to several days).

### Tool call counters
- `agent_builder_tool_call_default_agent`
  - Count of tool calls triggered by default agents.
- `agent_builder_tool_call_custom_agent`
  - Count of tool calls triggered by custom agents.
- `agent_builder_tool_call_mcp`
  - Count of tool calls triggered by MCP clients.
- `agent_builder_tool_call_api`
  - Count of tool calls triggered via direct API calls.
- `agent_builder_tool_call_a2a`
  - Count of tool calls triggered by agent-to-agent communication.

### LLM usage counters
- `agent_builder_llm_provider_{provider}`
  - Count of LLM invocations for a provider (sanitized string).
- `agent_builder_llm_model_{model}`
  - Count of LLM invocations for a model (sanitized string).

### Error counters
- `agent_builder_error_total`
  - Count of all errors surfaced to users.
- `agent_builder_error_conversations_with_errors`
  - Count of unique conversations that had at least one error.
- `agent_builder_error_by_type_{error_type}`
  - Count of errors by normalized error type/code.
  - For agent execution errors, the type is prefixed with
    `agentExecutionError_{code}` after normalization.

### Conversation round counters
- `agent_builder_rounds_1-5`
- `agent_builder_rounds_6-10`
- `agent_builder_rounds_11-20`
- `agent_builder_rounds_21-50`
- `agent_builder_rounds_51+`
  - Count of conversation rounds bucketed by current round number.
  - Counts rounds **started**, incremented on a round's first execution. A round paused for human
    input and never resumed still counts here. Compare against `agent_builder_round_complete`,
    which counts rounds **completed**: the difference is the abandonment rate.

### Skill invocation counters
- `agent_builder_skill_invocation_builtin`
  - Count of skill invocations from built-in skills.
- `agent_builder_skill_invocation_custom`
  - Count of skill invocations from user-created skills.
- `agent_builder_skill_invocation_plugin`
  - Count of skill invocations from plugin-bundled skills.

### Plugin import counters
- `agent_builder_plugin_import_url`
  - Count of plugins imported via URL.
- `agent_builder_plugin_import_upload`
  - Count of plugins imported via file upload.

### Query-to-result time counters
- `agent_builder_query_to_result_time_<1s`
- `agent_builder_query_to_result_time_1-5s`
- `agent_builder_query_to_result_time_5-10s`
- `agent_builder_query_to_result_time_10-30s`
- `agent_builder_query_to_result_time_30s+`
  - Count of query-to-result durations bucketed by latency. These buckets are
    currently tracked for usage counters but are not used in the snapshot payload.

