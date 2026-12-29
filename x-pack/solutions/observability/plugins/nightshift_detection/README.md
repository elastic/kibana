# Nightshift detection

The detection engine of Nightshift. It runs detection strategies per space on a schedule and stores
what they find as detection signals. The server is built with Kibana DI (`server/setup/`).

## Inspector

`public/` holds one hidden page for the engine's developers, `/app/nightshiftDetectionDebug`. It
calls `_tick` and `_reconcile` in the current space and shows what they return. **Set up this
space** finds or creates the `nightshift_detection` service account as the current user and calls
`_enable` with it; on stateful the account's role must exist first (`ensureNightshiftServiceAccountRoles`). The header shows
the engine's health (`/health`); **Runs** lists the space's newest run summaries through
`GET /internal/nightshift/detection/_debug/runs` (`manage_nightshift`), and a run opens what each
strategy did and noted. It has no nav link
and no gate besides the plugin being enabled, so it is deleted, with `public/`, the `_debug` routes
and the `nightshiftDetection` entry in `packages/kbn-rspack-optimizer/limits.yml`, before the plugin
is turned on in any shipped config.

## Availability

The plugin is off by default (`xpack.nightshiftDetection.enabled: false`) and off in every shipped
config. When loaded, `AvailabilityService` also requires the `nightshift.enabled` feature flag, an
Observability project on Serverless, the `nightshift:detection-engine` pricing feature and an
Enterprise license.

## Layout

Server code is grouped by what it does, so a new feature adds a folder instead of growing a shared one:

- `server/lib/<domain>/`: the logic. `engine/` runs a tick, `strategies/` holds what a tick runs, `signals/` and `state/` store what it finds and where it stopped, `service_account/` binds a space to its account, `workflows/` installs the managed workflows, `judge_case/` plans the case the judge reads, capping candidates, members per event and string length, and `grounding/` reads the evidence for the attachment and the tools. Only the plans are stored on the case.
- `server/agents/<agent>/` and `server/tools/<tool>/`: the Agent Builder agents and the tools they call, laid out as in `nightshift_investigations`.
- `server/utils/`: small helpers that more than one domain uses, one function per file, as in other Kibana plugins. A helper only one domain uses stays in that domain's folder.
- `server/routes/<feature>/`: one folder of routes per feature, built on `BaseEngineRoute`.
- `server/setup/bind_<feature>.ts`: the DI bindings of one feature, loaded from `server/index.ts`.

## Detection triager

The Nightshift Detection Triager (`nightshift.detection-triager`) reads a batch of one to ten
detection cases and answers each: a verdict per evidence item, whether the signal joins a candidate
event or another case of the batch, the severity, and the title, summary, hypothesis, confidence and
impact. It is registered at setup and installed in the default space at start, only when the plugin
is enabled (`xpack.nightshiftDetection.enabled`), so it never exists by default. Agent Builder is an
optional dependency: without it the engine runs and the triager, its attachment type and its tools
are not registered. Installation preserves the saved profile. Detection setup binds the profile to
the space's detection account, after which Agent Builder requires `manage_security` to edit it.

It is a plain Agent Builder agent: its input is a `platform.nightshift_detection_case` attachment
on the conversation, and its answer is one JSON object, `{ "answers": [...] }`, with one element per
case, each keyed by its `detection_id` and matching `common/detection_triager_answer.ts`. It writes
nothing.

### The detection case attachment

The engine inspector builds cases from its own signals in `.rule-events` and attaches those cases
directly. The attachment keeps a reference to each stored signal so grounding can verify the
planned evidence in the current space.

For callers replaying older Discovery detections, the attachment's `origin` is a JSON array of up to
`TRIAGER_BATCH_MAX` (10) significant-events detections as stored in
`.significant_events-detections`, the input Discovery reads, or one detection (a batch of one). The
attachment type sorts them oldest first, rejects an empty batch, more than the cap or a repeated
`detection_id`, and builds each case when the message is sent:

- The caller needs the Nightshift manage privilege in the space, and the space must
  be set up with its detection service account.
- The detection becomes a signal on the rule-backed query its `rule_uuid` names: the query's lines
  in the change-point bucket (1 minute for a critical rule, else 5) are its evidence, the query's one
  linked service (else the source) its entity, and the p-value its value. A detection with no such
  query, no change-point bucket or a query that is not filter-only gets no case. It is listed with
  its reason in the attachment's `unmapped` and the server log, and the rest of the batch is
  triaged; the message fails only when no detection maps. The triager and the reply never show
  `unmapped`, so a missing answer may be a skipped detection: sending it alone returns the reason.
- The detection keeps no count, so E1 also plans two counts of the query's matches. The series is per
  minute, from the hour before the change point to when the case is built, at most an hour past the
  bucket, split at the bucket's start. The history is per whole hour over the 7 days before the hour
  of the change; hours before the source had data are dropped. The first summary of E1 reads both and
  returns their digests, never the hourly buckets; a summary of a named `field` reads neither again.
  A rise is `since_change.per_hour` (the matches since the change, scaled to an hour) well above the
  history's highest hour, and still running within 5 minutes of `window_end`. Under 60 minutes since
  the change the raw `since_change.matches` is compared instead, against the history's highest hour
  or, with no whole hour measured, `since_change.before_same_minutes` (the highest earlier minute
  over the same minutes), since a rate scaled up from a few minutes overstates an ordinary hour.
  Both come back even when the bucket has no lines (a drop to zero) or the
  lines read failed, and a history that could not be read is `not_measured`, with a `reason`. When
  the history `timed_out`, the agent retries it once over one day with `history_days`, which returns
  the history alone. Every query the tools send must have a start and an end on `@timestamp`, or it
  is not sent. A query that cannot be counted, or whose series is too long to store, plans no series, the signal still maps,
  and the server log names it at debug level.
- Knowledge indicators and the dependency map are read as the space's detection service account,
  as the engine reads them. The stored attachment contains plans only. Each attachment read
  summarizes E1 and one member per candidate as the current caller, two summaries at a time.
  Before reading logs, Nightshift checks current access and recompiles the planned evidence
  from the space's rules, using the original planning time. Older attachments without plan
  inputs skip precomputation. A 20-second deadline covers verification and log reads.
  Failed verification withholds the batch. After verification, a timeout preserves completed
  summaries, cancels remaining reads and marks unfinished items as unavailable.
  The version 1 JSON representation keeps counts, digests and cited examples and omits column suggestions.
  The triager can retry failed reads and investigate gaps with the same caller-scoped tools.
- Outside the engine there are no stored events to join: a case can only join an earlier case of
  the same batch (see below), and a case with no candidates is a `new_event` case.
- An evidence item whose query an earlier item of the batch already has carries `same_as`. When
  the triager reads that original, it skips the repeat and cites the original's refs under the
  repeat's evidence id. An item with side reads shares only when its series, split and history agree.

```json
POST /api/agent_builder/converse
{
  "agent_id": "nightshift.detection-triager",
  "connector_id": "my-connector",
  "input": "Triage the attached detection cases.",
  "attachments": [{ "type": "platform.nightshift_detection_case", "origin": "<detections as a JSON array>" }]
}
```

nightshift-evals calls it this way and scores the answers with the evaluators Discovery uses, so
the two are compared on the same detections.

### Tools and joins

The three tools are read-only and read the conversation's cases. An evidence scope
names the `detection_id` of its case, because evidence ids (`E1`) repeat across cases. A source scope
and the topology tool name a `source_id` instead, so cases on one source share those reads:

- `platform.nightshift.detection_summarize_logs`: the total, first and last seen, up to 10 message patterns (count, span, an example and a ref) and, for a series item or an item planned with a series, its digest. The digest replaces the single buckets, which the model would pay for on every later call; a summary of a narrower window reads any part again. A source scope matches a column's whole value or, with `match: "phrase"`, words inside an analyzed text column. Use `match: "substring"` for literal character matching inside text or keyword values. Cite `reach_ref` for the measurement of `failing` over `total`. The `CATEGORIZE` grouping needs a platinum or trial license; without one the summary falls back to examples. Each example can carry `service.name`, `trace.id`, `transaction.id` and `http.request.id` from that same row. These values do not describe the whole pattern. Column discovery requests names, not values, from the newest 20 rows. The summary suggests up to 20 populated names and reports `columns_omitted`.
- `platform.nightshift.detection_sample_logs`: up to 20 rows of the named columns, newest or oldest first, each with a ref the triager cites in `row_refs`. Omit `fields` to preview up to 10 populated fields per row after the indicator's projection. The preview favors fields that tell the rows apart (held by some rows only, or with values that repeat) over ids and constants, and reports `fields_omitted` when it leaves out populated fields. Use explicit names to focus a follow-up; names that do not exist come back in `unknown_fields` beside the rows. A `logs-` ref hashes the query, so one read serves every case on its source.
- `platform.nightshift.lookup_service_topology`: what the dependency map of a source links to up to 10 names, each edge once, and whether each name is in the topology. It follows one hop unless `depth` asks for more. It runs as the detection service account, under the same privilege check as the case.

When join scoring reads the dependency map, `case.topology` reuses those reads. It shows
the signal's `roots`, direct callers and dependencies, then earlier signals in the same
source calling those dependencies. Each edge's `from` depends on `to`. `coverage` describes
the map reads; `omitted_edges` counts relevant edges cut for the 3,000-character snapshot
budget. If the roots alone exceed the budget, the snapshot is absent. Use the topology
tool for deeper paths and individual name checks.

Each tool's serialized data is limited to 3,000 characters. The map reports omitted edges.
If a log result cannot fit without losing required metadata, the tool returns an error instead of a partial citation.

The triager assigns impact roles from evidence, independently of topology coverage. An unmapped
component can be the origin. `impact.gaps` records missing names and relationships with evidence
for later knowledge extraction; the triager does not write knowledge indicators.

Batch cases join each other through the engine's join scoring. The builder maps each detection that
has a signal to it, orders them by signal time, and scores each signal against the earlier ones as open
events of one member (`scoreJoinCandidates`, then `decideJoin`, the same code the engine uses). A
signal with candidates is a `join` case: it carries the best few, with `relation`, `via` and
`minutes_apart`, and `omitted_candidates` for the rest. A candidate's `event.id` is the earlier
case's `detection_id`, and the triager picks one with `join_event_id` after reading both sides'
rows, or none. A signal with no candidates, the earliest one included, is a `new_event` case.
Candidates only point backwards, so a join cannot loop or name itself.

The map relates only services that are one edge apart or share a node, and a failure can reach
another through services that have no signal. So candidates are a shortlist, not the limit: the
triager may name any earlier case of the batch in `join_event_id`, when rows it read for the case,
such as a source read filtered by a trace or request id both cases carry, show the failures are
connected. The time gap then comes from the two signals' windows, since `minutes_apart` exists
only on a candidate. Nothing validates the id yet.

Both ends of a failing path can come before its middle, and then neither end relates to the other. A
signal with no earlier `same_entity` or `ki_edge` candidate is also offered the earlier signals it
reaches through others of the batch, as `linked_signals`. One place is reserved for the nearest of
them; the rest take the places its weaker candidates leave.
Every step must be a `same_entity` or `ki_edge` relation between two signals, so a service without a
signal links nothing. The engine's own scoring does not do this.

The inspector calls the triager. A `/converse` reply is chat
text: Agent Builder's system prompt asks the model to write for a person, in Markdown with JSON in
code blocks, while the triager's instructions ask for the JSON object alone, and `/converse` cannot
bind a reply to a schema. Only a run through `executeAgent` with an output schema guarantees the
shape. The cap of 10 cases per batch is provisional until a full batch is measured against the
120,000-character limit per case.

#### The triager service

`server/lib/triage/triager/` decides which cases the triager sees and what each case gets back. It
is not wired into the engine. Its caller, the triage step, builds a `CaseDetection` and a
`JudgeCase` for each signal and keeps the cases that `needsTriage` says need an answer.

- `planBatches` keeps the latest candidate of each series (`strategyId` and `groupHash`) and
  serves the queues (a signal's `source_id`, or its strategy id) round robin from a rotating
  cursor, so a loud source cannot take every slot. Older candidates of a series are `superseded`.
  Candidates beyond `getCapacity` (the calls left and the calls that fit before the run's
  deadline, times 10) are `templated` with reason `budget`. Each candidate lands in exactly one of
  `batches`, `templated` and `superseded`.
- `runTriager` makes one call per batch, one after another, and validates each answer against its
  case (`validateAnswer`). A citation can use an unambiguous row ref returned anywhere in the
  batch, or the local alias of repeated evidence. An absent or ambiguous ref is dropped and
  recorded as a correction. An answer that joins itself, a later or unknown case, or a case that fell back is
  invalid. A failed call never throws: the case gets the template (`buildTemplate`, severity
  `medium`) with a reason: `budget`, `mode`, `circuit_open`, `timeout`, `agent_error`,
  `invalid_answer` or `daily_cap`. A new event that a strategy's daily cap stops gets `daily_cap`.
- A call counts against the run and day limits when it starts, so a call that fails or times out
  still counts. The caller passes the day's total (`callsToday`); nothing here reads the run
  summaries. Three consecutive failures to prepare or run the judge open a space's circuit for 15
  minutes. The circuit and the planner's cursor live in memory per node, so a restart resets them.
- The strategy's daily cap applies to the triager's answers. A template never joins, so the triage
  step enforces the cap on any new event it opens, template or not. A superseded candidate has no
  result: the triage step leaves it untriaged.
- `createTriagerAgentRunner` dispatches the saved triager profile through Agent Builder. Agent Builder
  checks the caller's permission to invoke bound agents and runs the judge as the space's detection
  account. Replay checks the saved binding before dispatch. The adapter may move
  behind a workflow. The inspector's "Triage newest signals" button runs the whole path on the
  newest engine signals in the current space (`POST /internal/nightshift/detection/_triager_replay`).
  The attachment and answer validation use the same selected cases. Replay returns full answers
  under `results` and batch diagnostics under `activity`, including model-call counts when the
  round reports them. Replay waits for Agent Builder to finish and cancels the execution if the
  request disconnects. The attachment states whether the evidence item has hourly history and
  whether its read timed out, so the judge can choose when to retry.
- **Set up this space** attempts to bind a new shared profile. If the judge cannot be bound,
  engine setup succeeds and returns a `triagerBindingWarning`. Replay uses the template until the
  profile is bound to the detection account.
- To bind an existing profile, an Agent Builder administrator with `manage_security` and write
  access reviews its instructions and tools, sets its access to **Shared**, and removes explicit
  access grants. Then send `POST /internal/nightshift/detection/service_account/_enable` in the
  same space with the current `serviceAccountId` and `bindReviewedTriagerProfile: true`.
- Each attempted batch is recorded as `judge` / `call`. The run records `judge` /
  `template_fallback` for fallback cases and `cap` / `judge_call_cap` or `new_event_cap` for cap
  decisions. Validated answers record the effective and shipped instructions hashes.

Set deployment defaults and per-space mode overrides in `kibana.yml`:

```yaml
xpack.nightshiftDetection.triager:
  mode: judge # `template` writes every case without a model, for evals and air-gapped spaces
  spaceModes:
    evals: template
  maxCallsPerRun: 8 # 0 to 50; one call is a batch of up to 10 cases
  maxCallsPerDay: 500 # 0 to 5000, per space and UTC day; the caller supplies the day's total
  timeoutMs: 60000 # 5000 to 300000, per scheduled judge batch
```

The instructions are `server/agents/detection_triager/instructions/detection_triager.md.text`.

For a reach measurement, `reach_population` records the source, inclusive start, exclusive end
and filters that define `total`. Report narrower populations at their measured scope.
`queries_omitted` indicates that the response budget left out the query text. The `reach_query` stays unless the summary still exceeds the budget without the query, so an absent `reach_query` next to `queries_omitted` means it was not returned, not that none existed.

## Managed workflows

`WorkflowInstaller` installs and turns on every workflow listed in `DETECTION_WORKFLOW_IDS`
(`server/lib/workflows/workflow_registry.ts`). It installs each one off, bound to the space's service
account, and checks it runs as that account. The setup turns them on as its last step, so a setup that
fails or loses a race leaves nothing running. A workflow that cannot follow the others is turned off
again.

To add a workflow:

1. Define it in `@kbn/workflows/managed` with `defineBoundWorkflow`, with `pluginId: 'nightshiftDetection'`,
   under `managed/definitions/nightshift_detection/`, and register it in `managed/definitions/index.ts`.
2. List its id in `DETECTION_WORKFLOW_IDS`.
3. If it calls the plugin, add the route in `server/routes/<feature>/` and bind what it needs in
   `server/setup/bind_<feature>.ts`.

## Elasticsearch clients

Two clients, two identities:

- `DetectionEngineDataClient`: the space's detection service account, request-scoped. Generators read
  customer data with it.
- `DetectionEngineSystemClient`: `asInternalUser` (kibana_system). Every read and write on
  `.nightshift-detection_engine-*` goes through it, and so does the per-space run lock that
  `SpaceRunLock` takes in `.kibana_locks` (`@kbn/lock-manager`). The engine's data streams are
  registered with Core, which installs a stream's template only on its first `initializeClient`, so
  their writes go through Core's data stream client: the same kibana_system user.

## Activity log

Every run records what it decided, in words for people, in the hidden
`.nightshift-detection_engine-activity` data stream (30 days). A tick records, per strategy, the window
it `generate`d (`covered`, `failed`, `aborted`, `backlog_skipped`) and what it could `write`
(`stored`, `dropped`, `failed`); a rule reconciliation records one `rules` entry per rule it created,
deleted, turned on or off, skipped or failed to change, and per strategy whose resources failed. A
reconciliation has a run id of its own, returned by `_reconcile`. Entries carry a `sequence`, their
order within the run.

A step that wants entries injects `ActivityLog` from the run's scope and calls `record`;
`AccountScope.run` flushes it once the work ends, however it ends: after a tick's run lock is
released, but inside a reconciliation's space lock. Writing is best effort: a flush that fails is
logged and its entries are dropped. A flush that takes longer than 10 seconds is abandoned: its batch is
dropped if the stream's setup was still running, and may still land if the bulk write had started. Either
way the run, its signals and its generator state are not affected. Tests pass
`InMemoryActivityLog` and assert on what it holds.

There is no route that reads the log: query `.nightshift-detection_engine-activity` directly, filtering
on `space_id` and `run_id`, and sorting on `sequence` within a run. Entries become searchable only once
the run ends and flushes. Strategies run concurrently, so `sequence` is the order entries were
recorded: entries of different strategies interleave, and a reader who wants one strategy's order
filters on `strategy` before sorting.

The stream is created on the first write, and creating it needs the `kibana_system` grant from
elastic/elasticsearch#166272. Without the grant, runs still succeed but nothing is stored. A run with
nothing to record, such as a reconciliation that changes no rule, writes nothing either. So
`index_not_found_exception` only says that no entry was ever written; Kibana's log tells the two
apart: a flush that failed or timed out logs a warning with the run id. A warning does not prove the
entries are lost, so check the stream for that run id.

The stream's mapping is strict: a new field needs a mapping and a `version` bump. The judge and cost
fields are mapped already.

## Run summaries and health

Every tick that does not find the engine off writes one summary to the hidden
`.nightshift-detection_engine-run_summaries` data stream (14 days), after the run lock is released or
refused: its status (`ok`, `partial`, `failed`, `aborted`, `busy`), how long it took, and per due
strategy the window, the signals stored and breached, the skipped minutes, notes and error. A `busy`
tick writes one too, so a minute another run held reads differently from a minute nothing ran, and so
does a tick whose availability check throws, as `failed`. The counts later phases produce (outcomes,
events, judge calls, tokens, cost) are mapped and stay empty until those phases fill them. Writing is best effort and gives up after 10 seconds, like the activity log.

`GET /internal/nightshift/detection/health` (`read_nightshift`) computes the space's health from the
last hour of summaries, the strategies' generator states and the space's service account
(`computeHealth`, a pure function): per strategy its last run, lag (minutes behind now, less its settle
delay), failures in a row, last error and signals in the last hour. The space reads `degraded` when a
strategy lags more than three cadences or failed three runs in a row, `stalled` when no run ended in
the last 7 minutes (busy ticks don't count, so a run that never ends and keeps the lock reads
`stalled`), and `not_set_up` without a service account; `reasons` says why in words.

`GET /internal/nightshift/detection/strategies` (`read_nightshift`) lists every registered strategy
with its description, cadence and settle delay, the alerting rules it owns (read as the space's
detection service account, so the reader needs no Alerting privilege) and its health, including what
its last run noted. In a space that is not set up, every strategy has `rules: null` and the response
says `rules_unavailable_reason: 'not_set_up'`.

## Running it locally

Add to `config/kibana.dev.yml`:

```yaml
xpack.nightshiftDetection.enabled: true
xpack.security.serviceAccounts.enabled: true
```

## Setting up a space

The engine runs a space as the deployment's `nightshift_detection` service account. Kibana never
creates the account: a user with the `manage_security` cluster privilege and the Nightshift manage
privilege runs the setup, and the server only binds the space to the account it is given.

Like the rest of Nightshift, the engine writes in the default space only, unless the
`nightshift.multiSpace.enabled` feature flag is on. Elsewhere `_enable`, `_tick` and `_reconcile`
answer 400; the reads (and `_judge_case_replay`, which writes nothing) stay open in every space.

`POST /internal/nightshift/detection/service_account/_enable` with `{ "serviceAccountId": "<id>" }`
binds the space to an existing account. Calling it again with the same id changes nothing; another
space can reuse the account. Two `_enable` calls for the same space never run together: the second answers 409 while the first
holds the space's setup lock, and succeeds when called again.

Setting a space up also installs and enables its continuous detection workflow, `system-nightshift-continuous-detection-<space>`,
bound to the same account. It runs every minute and calls `POST /internal/nightshift/detection/_tick`
as the account. A user with `manage_nightshift` can call `_tick` too, and runs as the account;
`{ "skip_backlog": true }` starts every due strategy at its latest settled step instead of replaying
what it missed, and reports the minutes it skipped.

`GET /internal/nightshift/detection/service_account` reports the account a space runs as, the role
it must hold and whether the current user may set the space up.

The account's role must exist, and the engine never creates it:

- Stateful: create `nightshift_detection` with `ensureNightshiftServiceAccountRoles` from
  `@kbn/nightshift-shared` (tests, evals and local development do).
- Serverless: the role `_nightshift_detection` is predefined.

## Watching ticks

Each `_tick` answers with its `run_id`, a `status` (`completed`, `busy` when another tick holds the
space's run lock, `unavailable` when the engine turns off between the route's check and the run; an engine that is off answers 404 before that) and, per strategy, the window it covered, the
signals it wrote, the minutes it skipped, its notes and its error if it failed. A workflow run that
shows `busy` is normal while a long tick outlives its minute. A tick whose strategies failed still answers 200, so the workflow step succeeds: the `error` of each strategy in the body and the server logs are the signal until a later phase decides what should fail the run. The signals are in Alerting v2's
`.rule-events` data stream, with `source: elastic.nightshift_detection_engine`, and each strategy's
progress in the hidden `nightshift-detection-state` saved objects of the space. The runs themselves are in the workflow's execution history in
the Workflows app, under the space.

A setup that fails after it rebound a space to another account keeps the new binding, and the workflow keeps running as the previous account until a retry of `_enable` succeeds. Every tick is refused with 403 in between, so detection is paused for that space.

Turning the plugin off leaves the installed workflow calling a route that answers 404 every minute.
That is accepted, and there is no cleanup.
