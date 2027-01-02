# Context Engine

Server-side plugin for the Context Engine.

## AI Indices API

AI Indices attach a logical name to a single user index or data stream. AI Index records are stored in a Kibana system index
(`.context-engine-ai-indices`), separate from the backing data.

| Method   | Path                                                            | Description                          |
| -------- | --------------------------------------------------------------- | ------------------------------------ |
| `PUT`    | `/api/context_engine/ai_index/{id}`                               | Create or update an AI Index         |
| `GET`    | `/api/context_engine/ai_index/{id}`                               | Get an AI Index by id                |
| `GET`    | `/api/context_engine/ai_index`                                    | List AI Indices available to the caller (max 100) |
| `POST`   | `/api/context_engine/ai_index/_query`                             | Run ES\|QL against AI Indices        |
| `GET`    | `/api/context_engine/ai_index/{id}/_describe`                     | Describe an AI Index for querying    |
| `DELETE` | `/api/context_engine/ai_index/{id}`                               | Delete an AI Index                   |
| `PUT`    | `/internal/context_engine/ai_index/{id}/feedback_analysis`        | Update the feedback analysis config  |
| `GET`    | `/internal/context_engine/ai_index/{id}/_export`                  | Export an AI Index as one gzip file  |

Notes:

- The API is gated behind the `contextEngine:enabled` advanced setting
  (disabled by default). All routes return 404 while the setting is off.
- The `contextEngine:feedbackLoopEnabled` (global) advanced setting gates the
  feedback loop (disabled by default): the always-scheduled hourly
  `contextEngine:signalGenerator` background task turns Agent Builder trace
  spans into per-space signals, and no-ops while the setting is off.
- The backing store is set via `dest`, an object of the form
  `{ "type": "data_stream" | "index", "value": "<data stream or index>" }`.
  `dest.value` must match `dest.type` and name a single data stream or index;
  wildcards and comma-separated lists are rejected. It must start with
  `ai-index-ds-` for data streams or `ai-index-idx-` for indices (e.g.
  `ai-index-ds-foo`, `ai-index-idx-foo`), followed by a valid AI index id;
  system indices are not allowed.
- `automations` is an array of `{ "type": "workflow", "value": "<name>" }`
  objects. Required, may be empty.
- `sources` is an array whose entries are one of:
  - `{ "type": "esql", "value": "<ES|QL query>" }`, or
  - `{ "type": "connector", "value": "<connector id>" }` — an action-connector
    instance id (from Stack Management → Connectors). See
    [Connector sources](#connector-sources) below.
  Required, may be empty.
- Deleting an AI Index deletes **only** the AI Index entry. Backing indices
  are left untouched and must be removed with the Delete index API if desired.
- `feedback_analysis` configures this index's feedback loop. See
  [Feedback analysis configuration](#feedback-analysis-configuration) below.

## Listing AI Indices

`GET /api/context_engine/ai_index` returns the AI Indices the caller can use
in the current space. AI Index records are stored per space, so the list
starts from the entries registered in the request's space (from the URL:
`/s/{spaceId}/api/...`, default space otherwise). An entry is then listed
when the caller can read its backing index, including when that index is
empty or does not exist yet. It is not listed when the caller lacks `read` on
the backing index.

To decide, Kibana runs one small search per AI Index as the current user, in
a single `msearch`. Any error, timeout or failed shard on that search hides
the entry. The search deliberately does not set `ignore_unavailable`: with it,
an index the caller cannot read would look empty and be listed anyway. The
agent prompt's AI-index catalog uses the same rule.

## Querying AI Indices

`POST /api/context_engine/ai_index/_query` runs caller-supplied ES|QL as the
current user. Body: `{ query, params?, limit? }`. Three things are server-owned
and cannot be overridden:

- **Lifecycle filter.** A query that reads a registered AI Index's backing
  store (by name, pattern, or as one of several `FROM` targets) gets the
  knowledge indicator lifecycle pipeline inserted after `FROM`: only
  indicators whose `governance.lifecycle.status` is unset or `active` and
  whose `expires_at` is unset or in the future are returned, and
  `governance.*` is dropped from the result. A top-level `WHERE` command on a
  lifecycle field switches off that filter: `WHERE expires_at < NOW()` the
  expiry filter, `WHERE governance.lifecycle.status == "deleted"` the status
  filter. Naming a lifecycle field in `KEEP`, `SORT` or `EVAL`, or in a
  `WHERE` inside a `FORK` branch, leaves both filters on, and naming any
  `governance.*` field keeps `governance` in the result. When a
  data stream is read, only the newest revision of each `id` per
  target is considered in every case (`METADATA _id, _index` are added when
  missing). An index outside the registry is read as-is on its own; in a query
  that also reads a registered dest, the pipeline applies to every row. Only
  the first 2,500 AI Indices of the space by id (`MAX_SEARCHABLE_AI_INDICES`)
  count as registered here; reaching that limit logs a warning. `ai_index:*`
  recall has the same limit.
- **Space filter.** Documents are visible when they carry no
  `permissions.kibana.privileges` element (public), or when one is scoped to
  the request's space or to `*`. The space comes from the request URL
  (`/s/{spaceId}/api/...`, default space otherwise), so a caller cannot read
  another space's documents on any path. `contextEngine:enabled` is a per-space
  setting, so the route 404s in any space where it is off.
- **Row limit.** `limit` defaults to 100 and cannot exceed 1000. A trailing
  `LIMIT` in the query is capped to it; otherwise one is appended.

The query is otherwise a pass-through: it decides which indices it reads
(`FROM ai-index-idx-a,ai-index-ds-b` and `FROM ai-index-*` both work) and
Elasticsearch index privileges bound what it can reach. Elasticsearch 4xx
errors (bad ES|QL, missing index privilege) are returned with their status.

## Describing AI Indices

`GET /api/context_engine/ai_index/{id}/_describe` is the step before writing a
query. It returns `{ response: string }`: a free-form text context block meant
to be handed to an agent as-is, not parsed.

```
AI-index registry ID: sales-knowledge
Curated sales knowledge.
Backing Elasticsearch target (use only in ES|QL queries): ai-index-idx-sales-knowledge

Fields
@timestamp: date, searchable, aggregatable
content.semantic: semantic_text, searchable
title: text, searchable
type: keyword, searchable, aggregatable

Semantic fields
content.semantic

Knowledge item types
"document": 41
"detection rule": 3

Tags
"billing": 12

Example queries (adapt field names for non-canonical indices)

Full text search, lexical and semantic fused together (?query)
FROM ai-index-idx-sales-knowledge METADATA _id, _index, _score
| WHERE governance.lifecycle.status IS NULL OR governance.lifecycle.status == "active"
| WHERE expires_at IS NULL OR expires_at > NOW()
| FORK
    ( WHERE MATCH(title, ?query) OR ... | SORT _score DESC | LIMIT 20 )
    ( WHERE MATCH(title.semantic, ?query) OR ... | SORT _score DESC | LIMIT 20 )
| FUSE
...

Filter by knowledge item type and tag (?type, ?tag; tags is multi-valued, so MATCH)
...

Count by type
...
```

- The `Backing Elasticsearch target` line is `dest.value`, the string to put
  after `FROM`.
- `Fields` lists every mapped field, mapping-defined runtime fields included
  (`path: type`, then `searchable` and/or `aggregatable` when true), one per
  line, sorted by path and capped at 500;
  the heading becomes `Fields (showing 500 of N)` when capped. Types come from
  `_mapping`; `searchable`/`aggregatable` from `_field_caps`. A path mapped to
  different types across the matched indices is reported as `conflict`.
- `Semantic fields` lists the searchable `semantic_text` fields among those
  shown, detected from the mapping type. Omitted when there are none.
- `Knowledge item types` and `Tags` show the top 20 `type` / `tags` values by
  document count in the current space, active and unexpired only, one
  `"value": count` per line. Each
  section is omitted unless its field is an aggregatable `keyword` — always the
  case on canonical KI indices, but a custom index that maps `type` / `tags` as
  `text`, or inconsistently across a pattern, gets no counts. One ES|QL query
  per field backs both, through the same lifecycle pipeline as `_query`. Both
  sections are also omitted when the caller lacks `read` on the backing
  indices; the rest of the block still renders.
- `Example queries` are three fixed ES|QL shapes written for the canonical KI
  schema (`title`, `description`, `content`, their `.semantic` multi-fields,
  `type`, `tags`) with only the `FROM` target substituted. Each opens with the
  lifecycle pipeline for the dest type, so the filters the query API would add
  are visible and the same when run elsewhere. They use named
  parameters (`?query`; `?type` and `?tag`) meant for `_query`'s `params`. They
  run as-is on canonical indices; for other mappings the agent adapts field
  names from `Fields`.

Describe issues `_mapping` and `_field_caps` (both needed:
`_field_caps` reports `semantic_text` as `text`) plus the count queries, all
as the current user. 404 when the AI Index is not registered; Elasticsearch 4xx
from `_mapping` / `_field_caps` (missing `view_index_metadata`) is returned
with its status. The count queries are the exception: their 403 (missing `read`)
drops the counts sections instead. Each `_mapping` /
`_field_caps` response is capped at 20 MB before the field cap applies; a
target broad enough to exceed it returns 400.

### Privileges

`contextEngine:read` grants the routes; it grants **no** Elasticsearch index
privileges. Callers also need, on every backing index (`ai-index-*`):

- `read` to be listed. Without it the AI Index is left out of the list; there
  is no error;
- `read` to query, or Elasticsearch returns 403;
- `read` to export, or the route returns 403;
- `view_index_metadata` to describe (`_mapping` and `_field_caps`), or
  Elasticsearch returns 403. The counts aggregation also needs `read`; without
  it the two counts sections are omitted and the rest of the block is returned;
- `read` and `write` to create, update, or delete a knowledge indicator.

Two things decide what a caller can see: the space filter Kibana adds, and the
caller's own Elasticsearch permissions on the backing indices. Nothing checks
whether the caller could open the Kibana object a knowledge indicator describes.
That matters for the built-in SML index (`ai-index-idx-sml-data`): anyone with
Elasticsearch `read` on it may see knowledge indicators for dashboards, rules or
connectors they cannot open in Kibana. This is by design; the Elastic AI Index
is queried like any other index.

## Exporting an AI Index

`GET /internal/context_engine/ai_index/{id}/_export` returns every live
knowledge indicator of one AI Index as a single gzip file. It is for a client
that keeps a local copy and would otherwise page through `_query` to fill it.
aifs, the CLI that mounts an AI Index as a folder of files, uses it for a
mount's first read. The route is internal: the file is not a public contract,
and a change to its lines is a new version of the route.

Unpacked, the file is NDJSON:

```
{"snapshot":{"ai_index":"flights","as_of":"2026-12-08T09:00:00.000Z"}}
{"id":"fact-1","type":"fact.route","title":"...","content":"...","updated_at":"..."}
{"end":{"items":1}}
```

- The first line names the AI Index and `as_of`, a minute before the read
  started.
- Each line after it is one knowledge indicator with its `id`, `type`, `title`,
  `description`, `tags`, `content` and `updated_at`, in `id` order. A field it
  lacks is left out. `tags` is always a list.
- There is one line per `id`. When two documents in a plain index share an
  `id`, the most recently updated one is exported.
- The last line counts the knowledge indicators written. Kibana cannot change
  the status code once it has started sending, so a file without that line, or
  with a count that does not match, was cut short and must be discarded.

The export holds what `_query` returns: it runs as the current user through the
same lifecycle pipeline, space filter and optional `user_id` filter. Kibana
pages through the AI Index in `id` order to build it, so it is not one moment in
time. For a data stream, each page first finds the `id` it ends at and then runs
the lifecycle pipeline over the documents up to that `id` only, so a page does
not read every revision in the data stream. Every change made before `as_of` is in it; one made after may or may not
be. To catch up, query for knowledge indicators whose `updated_at` is at or
after `as_of`. `as_of` is set a minute back so that a write that was not
searchable yet, or one stamped by a Kibana node with a slower clock, is read
again and not missed.

A knowledge indicator is exported by its `id` field. A document without one is
left out, and an AI Index where no document has one exports as an empty file.
Here the export differs from `_query`, which returns such a document from a data
stream under its `_id`.

404 when the AI Index is not registered, 403 when the caller cannot read its
backing index. Each export writes one `ai_index_export` audit event when its
first page is read. A read that fails later cuts the stream, logs an error and
writes a second audit event with a failure outcome.

## Agent Builder tools

The `contextEngineAgentBuilder` plugin adds three read-only tools under
`platform.context_engine.*`. Each one runs the same code as the matching route
above, as the same user, so a tool and its route always return the same thing:

| Tool                | Route                                             | Result                                                                            |
| ------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------- |
| `list_ai_indices`   | `GET /api/context_engine/ai_index`                | `{ id, esql_target, description, managed, assigned_to_agent? }` per listed entry  |
| `describe_ai_index` | `GET /api/context_engine/ai_index/{id}/_describe` | `{ response }`, the text block describing the index                               |
| `query_ai_indices`  | `POST /api/context_engine/ai_index/_query`        | `{ columns, values }`                                                             |

`assigned_to_agent` is only set when an Agent Builder agent calls the tool. It
says whether that agent is configured with the index. Any other caller, such as
an MCP client, does not get the field.

`query_ai_indices` has no `time_range` or `filter` parameters. Time constraints
go in the ES|QL itself or in `params`. Its rows come back as a plain `other`
result, not `esql_results`. This is deliberate. In chat, an `esql_results`
result gets a "See in Discover" link that opens the raw query in Discover, and
when the agent asks for a chart the UI runs the raw query again in Lens. Both
run the query as written, without the space filter and row limit the server
adds, so they could show documents from other spaces.

To see the tools, a caller needs Agent Builder's `read` privilege; that is the
only check the MCP server does. To use them, the caller also needs Context
Engine's `read` privilege. Every tool checks this itself and returns an error
result when it is missing.

In Agent Builder chat, any agent with at least one AI Index gets the
`ki-retrieval` skill, and loading it gives the agent these three tools. When a
run offers Agent Builder's `recall` tool, the agent searches its AI Indices with
that, and the system prompt points it to `ki-retrieval` only to count or group
knowledge indicators, or to filter them on exact field values. The skill takes
each ES|QL target from an attached AI Index or from `list_ai_indices`, and
leaves space scoping to `query_ai_indices` rather than handing the agent a
filter to copy.

The space always comes from the request; it cannot be passed as a parameter. In
Agent Builder chat, it is the agent's space. Over MCP, it is the space in the
URL the MCP server is served from: `/api/agent_builder/mcp` is the default
space and `/s/{spaceId}/api/agent_builder/mcp` is another space.

## Feedback analysis configuration

Signal *generation* is global — one background task, one advanced setting.
Signal *analysis* is per AI Index, because the improvement it proposes targets
that index's KI pipeline. The configuration therefore lives on the AI Index
record:

```json
{
  "enabled": true,
  "agent_id": "my-analysis-agent",
  "schedule": { "interval": "24h" },
  "signal_time_range": { "type": "relative", "from": "now-30d" },
  "signal_filter": "tags: query_error",
  "allowed_actions": ["add_ki", "edit_ki"]
}
```

- `enabled` is *desired* state, reconciled onto the scheduler after the write.
  Enabling it schedules the analysis under the credentials of whoever asked, so
  the scheduler stays authoritative for whether analysis is really running.
- `agent_id` is the Agent Builder agent that analyzes this index's signals. It
  is also the agent the interactive "Analyze & improve" hand-off opens.
- `schedule.interval` defaults to `24h` and must be at least 15 minutes. Every
  run is an LLM analysis over a window of signals, so the interval is a cost
  control rather than only a scheduling detail.
- `signal_time_range` defaults to `now-30d` and is a **read filter only**: it
  narrows which signals a run selects over, and never deletes or retains
  them. A `relative` window must cover at least one schedule interval, or
  signals arriving between runs would never be analyzed. Overlapping windows
  are harmless, because re-proposals are de-duplicated downstream. An
  `absolute` window is an open-ended "since this date", so it is always
  accepted.
- `signal_filter` is KQL narrowing which signals a run analyzes, applied on top
  of `signal_time_range`. It is validated as KQL when written, so a typo cannot
  silently disable every scheduled run. It belongs here rather than in the
  generation pipeline: generation is global and stateful, so dropping a signal
  at write time would drop it for every consumer, permanently, whereas a read
  filter is per index and reversible.
- `allowed_actions` defaults to the full [improvement action
  taxonomy](common/http_api/improvement_actions.ts) and bounds what the
  analysis may propose for this index. Deployments routinely want an agent that
  may suggest KIs but never touch workflows, and an agent asked in a prompt to
  avoid an action is not prevented from taking it — so the allowed set is
  config that the apply step enforces, not prompt text. An empty list is
  observe-only: the run still reports what it found but may not propose a
  change.

The dedicated `PUT .../feedback_analysis` route replaces only this block,
leaving the rest of the record untouched. Unlike a full AI Index replace it is
permitted on **managed** AI Indices: their definition is owned by the plugin
that registers them, but which agent analyzes them and how often is operator
preference. Without that carve-out, the indices that ship by default would be
the only ones that could never be analyzed.

## Connector sources

A `connector` source references an action-connector instance whose type opts
in to the Context Engine — i.e. its spec declares `contextEngine` in
`supportedFeatureIds`. The value stored on the source is the connector
**instance id** (not the connector type). Human-readable names are resolved
at render time via the Actions API, so renaming a connector in Stack
Management does not leave a stale label on the AI Index.

Which connector types are eligible is derived at runtime from the Actions
plugin's connector-types registry:

```
GET /api/actions/connector_types?feature_id=contextEngine
```

To make a new connector eligible, add `'contextEngine'` to the
`supportedFeatureIds` list on the connector spec (in `kbn-connector-specs`).
No changes to the Context Engine plugin are required.

## Signals

Signals are observations classified from Agent Builder traces and stored in the
per-space `context-engine-signals-<space>` index. The AI Index detail page
renders a read-only **Signals** panel: a preaggregated grouped-by-tag list, a
drill-down into a group's individual signals (each with a trace waterfall in a
flyout), and an "Analyze & improve" button that opens Agent Builder when a chat
opener has been registered.

The panel is backed by two internal, read-only routes (reads run as the current
user against the current space's signals index):

| Method | Path                                      | Description                                            |
| ------ | ----------------------------------------- | ------------------------------------------------------ |
| `GET`  | `/internal/context_engine/signals/groups` | Signals grouped by tag (a terms aggregation over tags) |
| `GET`  | `/internal/context_engine/signals`        | The individual signals for a `tag` (paginated)         |

Both routes are gated by the same `contextEngine:enabled` advanced setting as
the AI Index API (they return 404 while it is off).

### Self-referential exclusion

The feedback loop does not generate signals about itself. Two filters exclude
its own reads.

**By target index.** `server/tasks/self_referential.ts` recognizes reads of the
loop's own observability surface: the `context-engine-` user namespace (signals,
improvements), the `.context-engine-` system namespace (the AI index registry),
and `traces-agent_builder.otel-*`. `build` in `server/tasks/transform.ts` drops
those spans before round context is computed, so an analysis round emits no
signals and does not affect the `looped` / `fell_back_to_raw` counters of the
round it shares a trace with. Matching is on namespace prefixes. A bare `FROM *`
is not treated as self-referential.

**By round.** `generate_signals` drops every span whose round loaded the
`analyze-and-improve` skill, identified from the round's `load_skill` span. The
lookup is scoped by `trace_id`, so a round whose skill load and queries fall in
different batches is still excluded. The watermark advances over the dropped
rounds.

The round filter depends on the agent calling `load_skill`; an agent carrying
the same guidance in its instructions goes unmarked.

## Session events

Harnesses such as Agent Builder save what happens in an agent session over HTTP. The route
is public and experimental:

```
POST /api/context_engine/memory/_save_event
```

```json
{
  "session_id": "3f9c2e1a-7b4d-4c8e-9a61-5d2f0b7e8c43",
  "ai_index_ids": ["ops-memory"],
  "events": [
    { "id": "evt-001", "type": "user", "turn_id": "turn-1", "event_at": "2026-11-16T09:58:00.000Z", "content": "Why is checkout latency up?" },
    { "id": "evt-002", "type": "tool", "turn_id": "turn-1", "event_at": "2026-11-16T09:58:32.000Z", "tool_call_id": "call-1", "tool_name": "search_logs", "status": "failed", "result": "Search timed out" }
  ]
}
```

Each event is one document in the `.context-engine-session-events` data stream, which
Elasticsearch owns. Readers group turns by `turn_id`, so there is no call to close a turn.
`type` is `user`, `assistant`, `reasoning`, `tool` or `meta`:

- `user` needs `content`; `assistant` may have `content` and `tool_calls`. The `content` of
  both is indexed for semantic search.
- `reasoning` may have `content`, which is stored but not indexed.
- `tool` needs `tool_call_id` and `tool_name`, and may have `status` (`successful`, `failed` or
  `null`). A `null` or missing status is stored as `unknown`.
- Every event needs `id`, `turn_id` and an ISO 8601 `event_at`, and may have a
  non-negative integer `seq`.

Any other field, such as a tool event's `result` or a tool call's `args`, is stored as sent in
`raw`, whatever its JSON type, and never read. `content` must be a string because it is
embedded, so a harness flattens content blocks into text first.

A request takes 1 to 1,000 events and up to 10 MB. The route validates the request as a whole,
so one bad event causes it to reject the request. The response has one result per event, in
request order:

- `created`: the event was saved.
- `failed`: Elasticsearch rejected the event, for example when its content could not be
  embedded. The reason is in `error`; resend the event to retry.

Elasticsearch generates each document's `_id`, so a resent event is stored again. Readers drop
duplicates by `session_id` and `id`, and a harness should send each event once and track what
it has sent.

The route runs synchronously, so a harness should send events in the background rather
than make the agent wait. It is gated by `contextEngine:enabled` and by the memory setting,
and returns 404 while either is off. The space comes from the request URL.

### Privileges and audit

The route needs `contextEngine:write`. Without `user_id`, the events belong to the caller. A
service account is keyed as `service_account:<id>`. Any other caller is keyed by its user
profile, as core's `userProfile.getCurrentProfileId()` resolves it: the profile of a UI
session, the API key owner's profile, or for basic authentication the profile Elasticsearch
activates for those credentials. A caller with neither, such as an API key whose owner never
logged in to Kibana, gets a 403 unless it names `user_id`.

Naming another user in `user_id` also needs `contextEngine:manage_memory`, for example on the
API key of a harness that saves events for many users. It is not part of All, so an
administrator grants it explicitly. Without it the request gets a 403.

Each AI index in `ai_index_ids` must exist in the space, or the route returns 404. The caller
needs the Elasticsearch `write` privilege on each backing index, checked with `has_privileges`,
or the route returns 403. If any AI index fails, the route rejects the request and saves
nothing.

After route authorization, request validation, and feature-flag checks pass, each request writes
one `memory_save_event` audit event. It records the user the events belong to in `user.target.id`,
the session in `kibana.saved_object`, and how many events were saved and failed. Requests
rejected by user-resolution or AI-index checks, failed writes, and batches where every event
fails are recorded as failures. Core adds the caller, the space and the request id.

## Session memory

Context Engine can remember and forget session memories over HTTP. Both routes are public
and experimental.

### Remember

```
POST /api/context_engine/memory/_remember
```

```json
{
  "session_id": "8f3c2a1e",
  "ai_index_ids": ["ops-memory"],
  "content": "checkout-service latency alert fired. Root cause is a connection pool limit after the 3.2 deploy.",
  "attributes": { "incident": "INC-4211" }
}
```

`session_id` and `content` are required. Pass `id` to revise an existing memory. The revision
replaces the memory in full, except that it keeps the memory's `occurred_at` unless it sends a new
one, and the route returns 404 if the memory does not exist, was
forgotten, or belongs to another user or space. Without `id`, the route generates a new UUID.
`ai_index_ids` lists the AI indices that dreaming promotes the memory into. `attributes` is a
map of string hints for dreaming. `occurred_at` is an optional ISO 8601 date and time for when
the memory happened, for a memory you import from the past. Dreaming works relative dates in
the memory ("yesterday") out from it instead of from when the memory was saved. Without it, the
save time stands in.

The route returns `202` with `{ "id": "..." }` and writes the memory in the background, because
`semantic_text` inference runs inside the index request. The memory becomes searchable after
the background write completes and Elasticsearch refreshes, so revising a memory immediately
after creating it can return 404 until the write is visible. The route does not report a failed
write in the response. Instead, it logs the error to the Kibana logs and writes a failure audit
event. When this Kibana instance is at its in-flight background write limit, the route returns
`429` with a `Retry-After` header.

The space comes from the request URL. The route returns 404 while `contextEngine:enabled` or
the memory setting is off. Each AI index in `ai_index_ids` must exist in the request space, or
the route returns 404. The caller must hold the Elasticsearch `write` privilege on each
backing index, or the route returns 403. A rejected request writes nothing.

### Forget

```
POST /api/context_engine/memory/_forget
```

```json
{ "ids": ["7c1f0b2e-5a43-4b0e-9a57-2f0f6f1d3a10"] }
```

`ids` takes 1 to 100 ids, and the route collapses duplicates. Forgetting writes a tombstone and
keeps the memory's revisions until retention removes them.

The response lists one outcome per unique id, in request order: `forgotten`,
`already_forgotten`, `not_found`, or `failed`. A `failed` entry includes `error` when
Elasticsearch rejects the tombstone.

The space comes from the request URL. The route reports a memory of another user or another
space as `not_found`, so it never reveals that the memory exists. It returns 404 while
`contextEngine:enabled` is off, and does not check the memory setting, so forgetting still
works after memory is turned off.

### Privileges and audit

Both routes require `contextEngine:write`. Without `user_id`, they act on the caller's own
memories, keyed by its user profile, or by `service_account:<id>` for a service account. Any
other caller without a user profile gets a 403.

Naming another user in `user_id` also requires `contextEngine:manage_memory`. That privilege
is not part of All, so an administrator must grant it. Without it, the request gets a 403
and the route audits the attempt as a failure. On `_forget`, when `user_id` does not match a
memory's owner, the route returns `not_found`.

After authorization (`contextEngine:write`), schema validation, and feature-flag checks pass,
`_remember` writes one `memory_remember` audit event per request when the background write
finishes or when the handler rejects the request, and `_forget` writes one `memory_forget`
audit event per unique id. Requests rejected before the handler (for example, missing
`contextEngine:write`, invalid request body, or Context Engine disabled) do not emit these
events. Both events record the authenticated actor in `user.*`, the memory's owner in
`user.target.id`, and the memory in `kibana.saved_object` when known (`user.target.id` is absent
when neither `user_id` nor a caller profile is available, and `kibana.saved_object.id` is absent
when `_remember` rejects a request before assigning an id). The routes record in-handler rejections,
background write errors, `not_found`, `failed`, and Elasticsearch errors as failures.

## Recall

`POST /api/context_engine/_recall` searches the stores in `include` for context relevant to
`query`. This public, experimental API requires `contextEngine:read` in the request space.

To find out what happened during a checkout incident, search the conversation and the
memories from that session alongside the team's AI index.

```console
POST kbn:/api/context_engine/_recall
{
  "query": "What caused checkout latency and when should we roll back?",
  "include": ["session_events", "session_memory", "ai_index:ops-memory"],
  "session_ids": ["checkout-incident-2026-12-01"],
  "format": "json"
}
```

| Store | What it returns |
| --- | --- |
| `session_events` | User and assistant messages with their `role` and `session_id`. |
| `session_memory` | The latest revision of each memory, excluding forgotten memories. |
| `ai_index:<id>` | Active, unexpired knowledge indicators from the named AI index. |
| `ai_index:*` | Knowledge indicators from all AI indices the caller can read in the space. |

Omit `user_id` to recall your own context. To recall another user's context, pass their
profile UID in `user_id`. This requires `contextEngine:manage_memory` in the request space.
AI index searches always use the caller's Elasticsearch privileges. An index the caller
cannot read contributes no results, even when the caller can manage another user's memory.

`session_ids` limits both session stores and leaves AI index results unchanged. Omit it to
search every session of the selected user in this space. Including either session store
requires `contextEngine:memoryEnabled`.

The HTTP response is always JSON and includes `took_ms`. With `"format": "json"`, the
`results` array contains one object per match. By default, the response contains a
`context` string with a YAML document. For example, a request with
`"include": ["session_events"]` can return the following YAML in `context`.

```yaml
results:
  - id: evt-002
    session_id: checkout-incident-2026-12-01
    source: session_events
    date: "2026-12-01T10:01:00.000Z"
    role: assistant
    content: We checked the checkout connection pool after the 3.2 deploy.
```

Results from all selected stores are ranked together. When more than one candidate matches,
recall requires a supported Elastic Inference Service (EIS) reranking endpoint. The optional
`token_budget` limits the approximate size of the returned context. It defaults to 6,000
tokens and always keeps the top result if one exists.

## Dreaming input

Dreaming reads what agents saved in the two session stores, and nothing from the AI index it
writes to or from traces.

- The dreaming workflow reads **session memories** with `context-engine.readSessionMemoryBatches`.
  It reads the memories that list the AI index in `ai_index_ids` and were remembered or revised
  since the last run, across all users of the space. A memory revised since is read once, as its
  latest revision. A forgotten memory, or one whose latest revision no longer lists the AI index,
  is left out. The read returns the ids of the memories in batches of 100, not the memories:
  each batch workflow loads its own with `context-engine.loadSessionMemories`, and the batches
  run in parallel.
- The transcript dreaming workflow reads **transcripts** with `context-engine.readSessionTranscripts`.
  It finds the events that list the AI index and were saved since the last run, then rebuilds
  each turn they belong to from all its events. A turn that continues after a run is read again,
  whole, by a later run. Reasoning and meta events are left out of a transcript, and a turn
  nobody said anything in is skipped. Events saved in the last 5 minutes wait for the next run,
  by default, so a turn still running is not read half way. The read returns the batches as
  references to their turns, not their transcripts: each batch workflow loads its own with
  `context-engine.loadSessionTranscripts`, so a run carries no more than one batch of transcripts
  between steps, and a read returns at most 100 batches, ending earlier when its turns would make more.
  Events saved in one request share a time, so `seq` orders the turns of a session among them. Events
  without a `seq` come first, ordered by id.

Both steps read as the internal user once they check that the workflow user can read AI
indices in the space, and the memories they return are visible to the space, not to the user
who saved them. A fact or entity cites the memories it came from as `session-memory://<id>`
and `session://<session id>/<turn id>`.

## Dreaming progress and failures

Memory dreaming and transcript dreaming each read page after page in a `drain` loop. Where the
last page stopped is the cursor, kept on the AI index document (`dreaming_cursors.memories` and
`dreaming_cursors.transcripts`) and never returned by the AI index API.

- A run reads the cursor with `context-engine.getDreamingCursor`. With no cursor (before the first
  save) it falls back to the output of the last successful run, then to the `workflow.getLastRun`
  window, and on a first run to `first_run_since` (see "Dreaming first run"). A saved cursor is
  read as saved, however old, so a backlog that a run left behind is continued where it stopped.
- Each pass of the loop saves the cursor with `context-engine.setDreamingCursor` in its
  `checkpoint` step, once the page is written. Memory dreaming saves the page's last memory and
  its id, except that when the read was not capped, or the page's last memory is later than the
  read time minus 30 seconds (compared in whole seconds), it saves the read time minus 30 seconds
  with no tie-breaker. Transcript dreaming saves where a capped page stopped, and, when the read
  was not capped, the end of the read window, which stops short of the events too recent to read.
- A timeout or failure before that step leaves the cursor where it was, so the next run reads the
  memories that sort after the saved cursor (by time, then id; a cursor with no tie-breaker is
  after every memory at its time). A failure never skips a memory that was read and not written.
  The same holds after a successful run: its saved cursor can be the read time minus 30 seconds, so
  the next run resumes after that cutoff, so it can read again memories whose revision timestamp is
  after it, whether or not they were already processed.
- The 30 seconds only covers the end of the read. A memory that becomes searchable after a read
  but sorts before the end of that page, by any lag, is not read by the next page, and once a
  later checkpoint passes it a retry does not recover it.
- A page read again goes to the model again. The check that skips memories a fact already cites
  keeps an existing item from counting a source twice, but it does not stop a replay from
  creating another fact, so a retry repeats the model calls for what it reads again and can write
  duplicates.
- `setDreamingCursor` never moves a cursor back: a cursor behind the saved one is not written, and
  the saved one is returned. It rejects a time more than 5 minutes in the future, and does not save
  during a test run, as `workflow.getLastRun` ignores test runs too.
- Dry runs and runs with `since` set never save the cursor, and a run with `since` set ignores it.
  When such a run stops at a cap, the run it queues gets where it stopped as its own `since` and
  `after` inputs (the tie-breaker within that time), so no item saved at the same time is skipped.
  A manual run takes `after` only together with `since`. For transcripts, pass the `resume_from` and
  `resume_after` of the same read. A malformed `after` fails the run, but a well-formed value from
  another read is not detected and can skip events saved at `since`.
- History (`workflow.getLastRun` and the last output) is read only when there is neither a `since`
  nor a saved cursor.
- Relationships and maintenance runs still start from the last successful run, or from
  `first_run_since` on a first run.

## Dreaming first run

A dreaming workflow with no successful run and no saved cursor reads all the history, so an AI
index with an older backlog is dreamed in full. The start is the `first_run_since` const of the
workflow definition (`dreaming`, `dreaming_transcripts`, `relationships` and `maintenance`),
`1970-01-01T00:00:00.000Z` by default. It is not part of the dreaming config and the UI does not
show it. A first run stops at the workflow's read limit like any other run. Dreaming and
transcript dreaming queue the next run from the cursor they saved, and relationships and
maintenance continue from where the last run stopped, so a large backlog takes several runs.

Only a first run starts there. A later run resumes from the saved cursor, else from the last run,
which is never more than 30 days back (`max_hours: 720`) when the schedule was paused for longer.
The saved cursor is not clamped, so a first run that stopped at its limit is continued where it
stopped. A manual run with the optional `since` input (ISO 8601) replaces all of these: it is not
clamped, and it ignores the saved cursor and the last run's resume point.

A failed branch of a `parallel` step fails the whole step by default (`mode: fail-fast`): branches
that have not started are skipped, branches in flight finish, and the step, and with it the run,
ends failed. Memory dreaming, transcript dreaming and relationships each run their batches in a
`parallel` step and set the mode explicitly. For the two dreaming workflows the page's `checkpoint`
step does not run, so the cursor does not move, and `workflow.getLastRun` does not count the failed
run. A branch already written stays written, and the next run reads the whole page again.
Relationships has no checkpoint, so after a failed branch its next run starts again from the last
successful run. `mode: settled` would run every branch and complete the step with the failures in
its output; these workflows do not use it, because a completed run would look green after dropping
a batch.

The workflow definitions set `max-step-size`, the Liquid limits and `max-iterations` themselves,
so a change to the engine defaults does not change what a dreaming run can carry.

## Transcript dreaming throughput

`modelTraceDreamingThroughput` (`server/dreaming/throughput_model.ts`) estimates what one transcript
dreaming run can process, and the measurements below were taken against a real model. The workflow
settings come from the managed definitions (`dreaming_transcripts.yaml`,
`dreaming_transcripts_batch.yaml`).

### How a run spends its time

A run reads pages in a `drain` loop. Each page is one `readSessionTranscripts` read, which returns
turn references in batches, and the batches run in a `parallel` step `concurrency` at a time, each in
a `dreaming_transcripts_batch` workflow with one model call.

```
batches / page = min(batches the read made, 100)       ceil(max_tokens / batch_tokens) when sessions pack fully
in flight      = min(concurrency, 20, task manager capacity (10), batches)
waves / page   = ceil(batches / in flight)
page seconds   = waves x (batch latency + engine time per wave) + read and checkpoint time
pages / run    = min(100, max(1, ceil(1440 / page seconds) - 1))   drain budget 1440s, loop cap 100
tokens / run   = pages x page tokens                  0 when the run or a batch times out
peak tokens / min = batch tokens x the batches that start in the first 60s of a run: the waves of the
                    first page (at 0, 1 wave time, 2 wave times, ...) and the following pages, each
                    starting one page time after the last
```

- The loop reads another page only while the time so far plus the slowest page stays under the
  drain budget (`drain_budget_seconds`, 1440s, a constant of the definition that is not derived from
  the 30m run timeout) and for at most 100 pages (`max-iterations`). The first page always runs, so
  a page that alone exceeds the run timeout leaves the run timed out with its cursor where it was.
- The 25m batch workflow timeout applies to each batch run on its own: its load, model call, retry
  and writes. A batch that exceeds it fails, which fails the page and the run (`fail-fast`).
- A run that stops at a cap queues the next run at once, so a backlog is drained by runs in a row,
  not one run per schedule interval (24h by default).
- Each running batch is a task of the node, and a node runs 10 tasks at once by default
  (`xpack.task_manager.capacity`), so a `parallel` step does not run more than 10 batches at a time
  there whatever its `concurrency` says. A larger capacity, as on a scaled deployment, lifts it.
- The run's concurrency key is per AI index, so nothing limits runs of different AI indices, or a backlog
  that queues the next run at once, from asking for more tasks than the node has. Task Manager then
  queues the surplus: batches wait for a slot and the run takes longer, and so does other work on the node.
  Spreading the schedules of the AI indices apart is not done yet.
- A batch sends its whole input when it starts, so the tokens a connector sees in the first minute of
  a page are those of every batch that starts in it: the batches in flight, and the next waves that
  start within the minute, and the next pages when a page takes under a minute, because the drain loop
  starts the next page at once and a connector's minute quota does not reset between pages. A 24s
  model call and 6s of engine time make a 30s wave, so 2 waves start in a minute and a default page
  of 12 batches (600k tokens) is all submitted in the first minute at concurrency 6 or more (8
  batches, 400k, at 4); its 60s page makes the next page start after the minute. A quick page counts
  several times: pages of 3 batches of 50k that take 10s put 6 pages, 900k tokens, in the first
  minute. The figure is an upper bound: it counts every batch that starts as `batch_tokens` (an uneven
  page has smaller ones), a page for at most its own tokens, and it spaces the waves by the batch
  latency you give, so give a fast batch for the bound (batches that end sooner start the next ones
  sooner). A connector that averages its limit over a longer window sees less, so this is the
  conservative reading.
- Batches are filled with whole sessions up to `batch_tokens`, so a page can hold more batches than
  `max_tokens / batch_tokens`, up to the 100 a read may return.
- Tokens are the workflow's estimate of transcript size. The prompt and the output are on top of
  them and count against the connector's limits.

### Settings the model reads

| Setting | Value | Where |
|---|---|---|
| `concurrency` of the batches `parallel` step | 8, engine ceiling 20, node capacity 10 | `dreaming_transcripts.yaml` |
| `size`, `max_tokens`, `batch_tokens` | 1000 events, 600k, 50k | `dreaming_transcripts.yaml` |
| Run `timeout`, `drain_budget_seconds` | 30m, 1440s (a separate constant) | `dreaming_transcripts.yaml` |
| `drain` loop `max-iterations` | 100 pages | `dreaming_transcripts.yaml` |
| Batch workflow `timeout` | 25m | `dreaming_transcripts_batch.yaml` |
| Model call retries | 2 attempts, 30s apart | `dreaming_transcripts_batch.yaml` |
| Batches per read, `parallel` fan-out | 100 | `MAX_SESSION_TRANSCRIPTS_BATCHES` |
| Schedule interval | 24h, at least 15m | `DEFAULT_DREAMING_INTERVAL` |

The read passes batches by reference, so a page's transcripts are not carried in a step output and
the 10mb `max-step-size` does not cap `max_tokens`.

### Measurements

Setup: Kibana and Elasticsearch on one machine, the model `anthropic-claude-5.5-opus` through the
Elastic Inference Service (EIS) as a `.inference` connector, the default task manager capacity, and
nothing else on the cluster. The data is synthetic agent sessions: 3 turns per session, each turn a
question, 4 tool results of about 12k characters and an answer, about 12k estimated tokens per turn.
One read gives 43 turns in 15 batches (one session per batch, about 37k tokens each) and 528k
tokens. The same page was read at every level with `dry_run: true`, which calls the model for every
batch and writes nothing, so the levels differ only in `concurrency`.

| Concurrency | In flight | Page seconds | Batch p50 / p95 / max (s) | Input tokens / min over the page | 429s and retries |
|---|---|---|---|---|---|
| 4 (the previous default) | 4 | 120 | 24.6 / 33.5 / 37.2 | 264k | none |
| 8 | 8 | 74 | 23.8 / 31.1 / 36.5 | 428k | none |
| 12 | 10 | 65 | 23.6 / 36.5 / 38.8 | 487k | none |
| 20, `max_tokens` 800k (19 batches, 700k tokens) | 10 | 60 | 25.7 / 32.0 / 34.3 | 700k | none |

A real run at concurrency 8 (writes on, the cursor moving) read the whole data set, 57 turns and 20
batches in 2 pages: 63.7s for the 15-batch page and 37.2s for the next, 102.5s in total, about 411k
input tokens per minute. Each batch's write took 0.7 to 2.5s. All batches ended on the first model
call.

What this says:

- The batch latency does not depend on the concurrency: about 24s p50 for 37k tokens from 4 to 10
  batches at once, so the connector's rate limit was not reached. The most it took was 700k input
  tokens in one minute: the 19-batch page of the 20 run was submitted within 32 seconds, and the
  15-batch page of the 8 run within 41 seconds, with about 370k of them at the start of the first
  wave.
- Concurrency 8 makes a page 1.6 times faster than 4, and 12 makes it 1.85 times faster. In flight
  stops at 10, the task manager capacity, so 12 and 20 behave as 10. Going from 8 to 12 makes a page
  14% faster, with the same first-minute tokens when the page fits two waves.
- Each wave costs about 6s more than the batch itself: the engine takes that long to start a batch
  after a slot frees up (4 to 7s per wave in the runs). The model takes it as `waveOverheadSeconds`.
- The model predicts the measured page seconds from the measured p50 (24s) and 6s per wave, with the
  measured 15 batches: 120s at 4, 60s at 8 (74s measured with writes off, 64s with them on), and 60s
  at 12 and 20 (65s and 60s). Without the batch count, the fully packed estimate says 12 batches
  and underestimates this data.
- Drain budget: at 64s a page, a run reads 22 pages in the 1440s budget, about 11M tokens at 528k a
  page; at 120s, 11 pages and 5.8M.
- No timeout was near: the slowest batch took 39s against 25m, and the longest run 2 minutes
  against 30m.

### Defaults

| Setting | Was | Now | Why |
|---|---|---|---|
| `concurrency` of the transcript batches | 4 | 8 | 1.6 times the speed of a page and 1.7 to 2 times the tokens of a run, with no 429 and no change in batch latency up to 700k tokens a minute. For one AI index it leaves 2 of the node's 10 tasks for the run itself and other work; the budget is per AI index, so runs of several indices at the same time add up (see below). It was chosen where EIS reached no limit: it does not lower the tokens a connector sees in the first minute of a run (see below). |
| `max_tokens`, `batch_tokens` | 600k, 50k | unchanged | Not varied. A larger page would cut the time lost to the last, partly empty wave. |
| Run `timeout`, drain budget, batch timeout | 30m, 1440s, 25m | unchanged | The measured runs used a fraction of them. |
| Memory dreaming and relationships `concurrency` | 4 | unchanged | Not measured. |

What a connector sees in the first minute of a run depends on the concurrency and the batch
latency. With the measured 24s model call and 6s of engine time per wave, a fully packed page of 12
batches of 50k tokens submits:

| Concurrency | Batches in the first minute | Tokens in the first minute |
|---|---|---|
| 4 | 8 | 400k |
| 6 | 12 | 600k |
| 8 | 12 | 600k |
| 12 (10 in flight) | 12 | 600k |

The model's figure is an upper bound that counts every started batch as `batch_tokens`. The measured
page of 15 batches had batches of about 35k tokens, so the first minute at concurrency 4 held about
280k tokens against the 400k bound, and at 8 and above the whole 528k, which the bound also gives
because a page counts for at most its own tokens.
So 8 is not a gentler default than 12 for a connector with a low limit. A connector that accepts
fewer input tokens per minute than the page needs a lower concurrency, or a smaller `max_tokens`:
`maxConcurrencyWithinRate` solves it for a known rate. The default of 8 comes from EIS, where no limit
was reached; a weaker connector, such as one with a tokens-per-minute quota of a few hundred
thousand, may need it lowered. Where a run fails on rate limits, the model call retries twice, 30s
apart, and then the page fails and is read again by the next run.

### Not measured

One model (Opus 5.5 on EIS) and one machine. Connectors with lower limits, other models and their
latency by `batch_tokens`, a node with a larger task manager capacity, other tasks competing for the
node's capacity, and pages of the default fully packed 12 batches were not run. The data is
synthetic and its output is small, so the model call time of real transcripts that produce up to 200
facts and entities per batch can be longer.

## Memory smoke tests

Two runs of one scenario check the whole memory path: `_remember` stores a unique project fact under one session, dreaming promotes it into an AI index, and a fresh `_recall` that names no session returns it.

- **CI**: the Scout API spec `test/scout_agent_builder/api/tests/memory_remember_dream_recall.spec.ts`. The LLM proxy scripts only the dreaming model. Kibana runs the real remember, dreaming, knowledge indicator write and recall code. The spec checks the stored session memory, the dreaming prompt, the recalled fact and the citation from the dreamed knowledge indicator back to the remembered memory.

  ```sh
  node scripts/scout.js run-tests --arch stateful --domain classic --testFiles x-pack/platform/plugins/shared/context_engine/test/scout_agent_builder/api/tests/memory_remember_dream_recall.spec.ts
  ```

- **Local, with a real model**: `node scripts/context_engine_memory_smoke.js` runs the scenario against a stack that is already running, with an Elastic Inference Service (EIS) connector as the dreaming model. Start Elasticsearch with `pnpm es snapshot --eis` (which sets the trial license, the EIS URL and the Cloud Connected Mode key) and Kibana with `pnpm start --eis` first, so Kibana has a chat-capable EIS connector. It passes or fails only on the `_recall` response and exits 0 or 1.

  | Flag | Meaning |
  |---|---|
  | `--kibana-url`, `--es-url` | Where the stack runs. Default: `config/kibana.dev.yml`. |
  | `--es-username`, `--es-password` | Credentials. Default: `elastic` / `changeme`. |
  | `--connector-id` | The dreaming connector. Default: the first chat-capable EIS connector. |
  | `--space` | The Kibana space. Default: `default`. |
  | `--timeout` | Seconds to wait for recall. Default: 180. |

  The script turns on `contextEngine:enabled` and `contextEngine:memoryEnabled`, creates a temporary AI index, memory and API key, and removes them and restores the settings when it ends, including on Ctrl-C. Where the connecting user cannot delete from `.context-engine-session-memory`, it warns and lists the leftovers instead. Installing dreaming schedules a run straight away, so both modes first wait for that run to finish before they remember the fact. This is a readiness wait only: it does not retry anything, and in the local script a failed or inconclusive wait logs a warning and never changes the verdict. It is not part of any CI pipeline.

## Improvements

An **improvement** is a proposed change to one AI Index's KI pipeline, derived
from that index's signals. They live in the `context-engine-improvements` index,
exposed to the server as
`ContextEnginePluginStart.getImprovementsService(esClient, spaceId)` and written
by an analysis run (see [Feedback analysis runs](#feedback-analysis-runs)). The
review UI that applies them comes later.

Improvements are **scoped to the space of the AI Index they target**, which is
the space the service is constructed for. Every read filters on it and every
write stamps it, so `list`, `get`, `transition` and `deleteByAiIndex` cannot
reach another space's rows, and the same AI Index id in two spaces keeps two
independent sets of improvements. Documents written before the store was
space-scoped carry no `space` and are treated as belonging to the default
space.

The lifecycle is an **append log** rather than a mutable status field, so the
record of what the loop did to a user's index survives every transition:

- `improvement_id` is the stable lineage key, derived idempotently from
  `hash(space + ai_index_id + change_fingerprint)`. The fingerprint describes the
  proposed fix (e.g. `remove_workflow:<workflow_id>`) and contains no free text,
  so a re-run over the same latent problem appends a revision instead of
  creating a near-duplicate row.
- `revision_id` is the ES `_id`; every write, including APPLY / REJECT, appends
  a revision carrying `previous_revision_id`.
- `latest: true` marks the head of each lineage, and `list`/`get` filter on it.
  A boolean flag rather than `collapse`, because `collapse` makes
  `track_total_hits` count hits instead of groups and the review UI needs an
  exact total to paginate.
- Transitions are serialized by retiring the current head under
  `if_seq_no`/`if_primary_term` before appending. A reviewer who loses that race
  appends nothing and gets a conflict, so the log can never hold both an
  `applied` and a `rejected` head for the same improvement.
- A batch `write` skips only the lineages that lost that race, rather than
  abandoning the batch. A bulk applies each operation independently, so the
  other heads are already retired by then; dropping them would leave those
  lineages with no `latest` revision at all.
- OCC only guards a lineage that already has a head. The first revision of a
  brand-new `improvement_id` has nothing to guard it, so two runs writing the
  same new improvement concurrently can both append a head. Analysis runs for
  one AI Index are therefore expected to be serialized. Should it happen anyway,
  it is self-healing rather than permanent: a head lookup returns every head of
  a lineage and the next `write` or `transition` retires all of them, so the
  lineage converges back to a single head.
- `failed` is a status, not an error return: an approval whose apply step errors
  stays visible and retryable, with the reason on `resolution.error`.
- A rejection keeps the reviewer's rationale on `resolution.reason`, so the next
  run knows a fix was considered and turned down rather than re-proposing it.

### Privileges

`context-engine-improvements` is a **user-owned index**, and needs no grant on
the `kibana_system` role. The work is split so that no single actor needs both
halves:

- **Kibana** installs the `context-engine-improvements` index template at start,
  which needs only the cluster-level `manage_index_templates` it already holds.
- **The caller** creates the index on the first write, and Elasticsearch applies
  the template's mappings to it. Every subsequent read and write is authorized
  against that caller too, so `getImprovementsService` takes the client to act
  through, alongside the space to scope to, and callers pass a request-scoped
  client.

This is what keeps the store off the internal user. Applying mappings lazily per
operation instead — the usual storage-adapter pattern — would need `manage` on
the index from whoever performed it, including anyone merely reading the review
UI. Writers need `create_index` plus `write`; readers need `read`.

## Feedback analysis runs

A **run** is one pass of the loop over a single AI index: read that index's
signals, work out what would make it serve agents better, and record the
proposals in the improvements store. Runs are scheduled per AI index by
`feedback_analysis` (see [Feedback analysis configuration](#feedback-analysis-configuration)).

| Step                                | Description              |
| ----------------------------------- | ------------------------ |
| `context-engine.getFeedbackContext` | Everything one run reads |
| `context-engine.recordImprovements` | Record what a run proposed |

Both are workflow steps, not HTTP routes, and both reach plugin services
directly: the signal selection code and the improvements service, whose write is
a read-modify-write under optimistic concurrency control.

Both steps require the `context_engine:feedbackLoop` advanced setting and act as
the workflow owner. A scheduled run is a managed workflow owned by a real user;
nothing here reads or writes as Kibana.

### The runner

The runner is the `system-context-engine-feedback-analysis` managed workflow,
installed once per AI index with the index id and interval templated in. Its
shape is three steps: fetch the context, run the index's agent against it with
a forced output schema, record the result.

The briefing is handed over as the agent's `message`. It instructs the agent to
load the `analyze-and-improve` skill before reading anything, so the run carries
the analysis playbook whichever agent the index is configured with.

The briefing does not carry prior proposals, only how many there are and where
they stand. A run cannot be handed the history that matters to it, because until
it has read the signals it does not know what it is about to suggest, and an
index accumulates more targets than fit in a prompt. So the briefing hands over
an ES|QL query instead: once the run knows what it wants to change, it reads that
target's lineage out of `context-engine-improvements` itself, filtering
`ai_index_id` and `latest`, then `target.ki_id`, `target.workflow_id` or
`target.subject`. This is why `resolution` is mapped where `payload` is not —
ES|QL can only select mapped fields, and a rejection without `resolution.reason`
tells the run nothing it can act on. The query lives in the briefing rather than
only in the skill because the briefing is the one part of a run that cannot be
replaced by configuring a different agent.

The `platform.context_engine.ai_index` attachment is not used: it carries the
install and save tools and the authority to write to the index, which belong to
the interactive setup conversation. How that conversation asks the user is in
the Context Engine agent's instructions.

The `ai.agent` step runs under the workflow owner's identity — the user who
turned analysis on. The conversation it creates is private to that user, Agent
Builder's default: a run reads the index's data under the owner's privileges,
and its rounds quote what it read.

The instance is installed in the space of the AI index it analyzes, so enable,
disable and delete address that space's schedule and no other. The workflow
document id has to carry the space itself: it is the ES `_id` and is unique per
index regardless of the document's `spaceId`, so suffixing it with the AI index
id alone would point two spaces holding the same id at one shared document. The
space is folded in as a hash rather than appended, because space ids and AI
index ids both allow hyphens (`<space>-<aiIndexId>` would make `('a-b', 'c')`
and `('a', 'b-c')` collide) and space ids have no length cap while the `_id`
does.

The workflow carries a `concurrency` guard keyed on the AI index with
`strategy: drop`, so two runs for one index never overlap.

Turning analysis on installs the instance and then enables it; turning it off
uninstalls it. Both steps matter, because installing a managed workflow only
writes its document: enabling is what registers the scheduled trigger with Task
Manager, under an API key minted from the request that enabled it. That is where
the owner identity above comes from, and why the template ships `enabled: false`
— an installed-but-never-enabled instance would look configured and never run.
Disabling needs no such care, since uninstalling drops the trigger along with the
document.

Enabling an already-enabled instance re-mints that key, so every write of the
configuration reconciles rather than only the writes that change it. The schedule
then belongs to whoever saved it last instead of expiring with the account that
first turned it on.

The definition is `enablement: 'restorable'` rather than `'enforced'` for the
same reason: enforced enablement reapplies the template's `enabled` on every
managed update, which would unschedule a running instance the next time this
definition ships a new version.

Changing the interval reinstalls, since a scheduled trigger's interval is written
into the YAML at install time. Everything else about a run — which agent, which
signals, which actions — is read per run through the context step.

Reconciliation is best-effort and happens after the configuration is stored. A
failure to reconcile does not fail the configuration write.

### Selecting an index's signals

A run selects over everything `signal_time_range` and `signal_filter` admit,
with no restriction by signal type. A signal's type governs how it is
*attributed* to an AI index. A signal is admitted by any of three paths:

1. **Retrieval.** A `ki_retrieval` tool call names the KI index it read in
   `data.target_index`, matched exactly against the AI index's `dest.value`.
2. **Fallback.** A `raw_access` tool call names no KI index. It is attributed
   two ways: by target, against the raw indices the index's own ES|QL sources
   read; and by conversation, against conversations tied to the index by the
   first pass.
3. **Everything else.** A signal that is not a tool call carries no `query_kind`
   or `target_index`, so the window and the index's `signal_filter` are what
   scope it. It reaches the run's total but forms no pattern, since patterns are
   keyed on fields it does not have.

**Only the AI index's own space is read.** Signals live one index per space, so
a run reads `context-engine-signals-<space>` for the space its AI index belongs
to and nothing else, which keeps an improvement's evidence inside the space its
reviewer can open. The space is recorded on each improvement's
`provenance.signal_spaces`.

Signals are folded into ranked patterns — grouped by tag, target index and tool,
and scored by frequency weighted by tag. The grouping is a `multi_terms`
aggregation over the whole window, so a pattern's count is the number of signals
that occurred, not the number a run read. Each bucket carries its own `top_hits`,
so the example query and provenance ids attached to a pattern are drawn from the
signals in that pattern: a group that has a count always has evidence to go with
it. No documents are read outside the aggregation.

Bucketing is on the multi-valued `tags` field, so a signal tagged both
`query_error` and `coverage_gap` counts in both patterns, and an untagged signal
produces no bucket. The evidence hits arrive newest first, but an errored signal
is preferred as the example where the bucket has one, since a failing query
describes a pattern better than a successful one.

A run happens only when there are patterns, not merely signals.

### What a run may propose

The run answers with structured output. Its schema is built from the index's
`allowed_actions`, narrowing the `action` enum to what is permitted, or omitting
the improvements array for an observe-only index. The policy is enforced again
on write, re-read from the index.

The server derives each `improvement_id` from the action and its target; a run
cannot name its own.

A bad proposal is skipped, not fatal. Every rejection comes back as a `skipped`
entry with a reason: `invalid`, `action_not_allowed`, `duplicate`, `conflict`,
or `limit_exceeded`.

