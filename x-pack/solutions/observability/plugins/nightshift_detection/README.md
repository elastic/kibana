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
are not registered. Setup binds the saved profile to the detection account. Editing a bound
profile requires `manage_security`.

It is a plain Agent Builder agent: its input is a `platform.nightshift_detection_case` attachment
on the conversation, and its answer is one JSON object, `{ "answers": [...] }`, with one element per
case, each keyed by its `detection_id` and matching `common/detection_triager_answer.ts`. It writes
nothing.

### The detection case attachment

Inspector replay builds cases from stored signals in `.rule-events` and uses those signals to
verify planned evidence.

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
  For a sustained rise, compare the hourly rate with the highest historical hour. For a rise
  under an hour, compare the raw count. Without hourly history, use the actual preceding hour
  or the same number of preceding minutes for shorter rises. The fallback requires complete
  minute buckets and a match at or before the comparison starts. An older document elsewhere
  in the index cannot establish coverage for the indicator.
  The series and history digests come back even when the bucket has no lines (a drop to zero) or the
  lines read failed. For Known Failures signals, the attachment advertises history without reading
  or embedding it. On demand, the triager requests three days by default (seven maximum)
  and retries once with one day after a timeout. Empty buckets can reflect ingestion gaps.
  Recurrence needs evidence of a separate earlier episode of the same failure.
  Measure reach for the affected operation before relying on a rise. The same ongoing failure
  can appear in the comparison window. A rise across unrelated failures cannot establish
  severity for one path.
  A read that could not measure history returns `not_measured` and a reason. Every query
  the tools send must have a start and an end on `@timestamp`, or it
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

- `platform.nightshift.detection_summarize_logs`: the total, first and last seen, up to 10 message patterns (count, span, an example and a ref) and, for a series item or an item planned with a series, its digest. The digest replaces the single buckets, which the model would pay for on every later call; a summary of a narrower window reads any part again. A source scope matches a column's whole value or, with `match: "phrase"`, words inside an analyzed text column. Use `match: "substring"` for literal character matching inside text or keyword values. Cite `reach_ref` for the measurement of `failing` over `total`. With `group_by`, one or two mapped columns give up to ten groups by count, including zero-failure groups. Multivalued groups may overlap. The `CATEGORIZE` grouping needs a platinum or trial license; without one the summary falls back to examples. Each example can carry `service.name`, `trace.id`, `transaction.id` and `http.request.id` from that same row. These values do not describe the whole pattern. Column discovery requests names, not values, from the newest 20 rows. The summary suggests up to 20 populated names and reports `columns_omitted`.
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
only on a candidate.

Both ends of a failing path can come before its middle, and then neither end relates to the other. A
signal with no earlier `same_entity` or `ki_edge` candidate is also offered the earlier signals it
reaches through others of the batch, as `linked_signals`. One place is reserved for the nearest of
them; the rest take the places its weaker candidates leave.
Every step must be a `same_entity` or `ki_edge` relation between two signals, so a service without a
signal links nothing. The engine's own scoring does not do this.

#### The triager service

**Triage → Run batch triage** runs the judge on the current space's signals through
`POST /internal/nightshift/detection/_triager_replay`. Replay waits under Agent Builder's limits
and returns validated answers in `results` and diagnostics in `activity`. Scheduled ticks still
generate signals. Replay uses GPT-6 Luna by default, like Discovery. To select a different endpoint
for replay, use **Model management > Feature settings > Nightshift > Detection triager**.
With **Default connector only** on, replay runs only when the default connector is GPT-6 Luna.
With any other default, the model is blocked and every case gets the template.
Only the connector saved for Detection triager is used: its saved reasoning effort is not applied.

The service batches up to ten cases, keeps the newest case per series, and falls back to a
medium-severity template when the judge cannot answer or exceeds its budget.

**Triage → Run sequential triage (dry run)** on `/app/nightshiftDetectionDebug` replays
the latest stored signal per series, up to ten series,
oldest minute first and highest importance first within a minute. It starts with an empty working
set and applies each outcome before judging the next signal. Like batch replay, it waits under
Agent Builder's limits. Each replay starts its judge and new-event counts at zero. The result
shows the signal outcomes and simulated event membership.
Expand **Raw response** to inspect judge answers and activity, or use **Cancel dry run** to stop
an in-progress replay. The replay writes no signals or events.

Both replay modes ground cases against stored readings in the current space and use the space's
bound detection agent.

Setup returns `triagerBindingWarning` if judge binding fails. The engine stays enabled and replay
uses the template until the judge is bound. An Agent Builder admin with `manage_security` and
profile write access can rerun setup to bind the judge.
An unbound profile must be system-owned, unmodified and Shared without explicit grants.
For an edited unbound profile, save any changes, delete it in Agent Builder, and rerun setup to
reinstall and bind it. Deleting the profile removes its saved configuration.

```yaml
xpack.nightshiftDetection.triager:
  mode: judge
  spaceModes:
    evals: template
  maxCallsPerRun: 8
  maxCallsPerDay: 500
  timeoutMs: 60000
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

Events live in `.rule-events`. The hidden `.nightshift-detection_engine-triage-queue` data stream
retains immutable queue revisions for 30 days. Core scopes writes and searches to the run's space.
Each series and bucket progresses from pending to decided to published. A delayed enqueue cannot
outrank a saved decision or publication. Resume the saved decision on retry.

Deduplicate `queue_id` across pages within each tick. After rollover, replaying a reading with a
different priority can place it on another page. Deferred entries stay eligible for later ticks.

Run triage under the existing `SpaceRunLock`. Concurrent appends cannot enforce exclusive ownership.
Before tick integration, verify the replay window fits retention and handle ambiguous publication
acknowledgements.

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

## Handing a space over from Discovery

Temporary: this goes away with the legacy Significant Events cleanup.

While `xpack.significantEvents.discovery.enabled` is `true`, the default, Discovery keeps running
its scheduled detection and review workflows and backs knowledge indicator (KI) queries with its
own rules, and the engine leaves it alone. To hand a space over to the engine:

1. Set `xpack.significantEvents.discovery.enabled: false` on every Kibana node and restart them.
   From then on a space's first source no longer turns scheduled discovery on, the scheduled
   discovery settings refuse to turn it on (403), and a new KI query gets no rule.
2. Set the space up for the engine, as in [Setting up a space](#setting-up-a-space): `_enable` with
   the detection account.

The rest needs no call:

- `_enable` retires Discovery in the space right away: its scheduled workflows and scheduled
  discovery setting go off, and every rule behind a KI query is disabled. It also starts a tick and
  a reconciliation.
- About 35 seconds later that reconciliation ends. If it completed with no failed operation, no
  strategy error and no rule skipped for the space's budget, and the engine reports `healthy`, it
  purges Discovery: the scheduled workflows are uninstalled and the disabled rules deleted.
  Otherwise the space stays retired and each later clean reconciliation tries the purge again.

A space set up before the key went to `false` is retired by its next clean reconciliation and
purged by the one after.

The handover is one-way. No API turns Discovery back on in a retired or purged space, and setting
the key back to `true` doesn't either: it only stops the engine from handing over more spaces, and a
retired space then stays retired without being purged. A purge deletes rules that can't be restored.

### Checking a space afterwards

Call these in the space (`/s/<space>/…` outside the default one):

- Kibana logs, logger `plugins.significantEvents.discovery-handover`:
  `Discovery handover in space "<space>": Discovery is retired; …`, then
  `…: Discovery is purged; its workflows and rules are deleted`. A `warn` that lists failures means
  a step left something behind: the next clean reconciliation retries it, and so does the next
  managed workflow install for a retire.
- `GET /api/workflows/workflow/system-significant-events-scheduled-detection-<space>`, and the same
  for `…-scheduled-review-<space>`: 404 once purged, `enabled: false` while retired.
- `GET /api/alerting/v2/rules`: no rule tagged `nightshift:source:<source id>` once purged, none
  enabled while retired.
- `GET /internal/nightshift/detection/health`: `status: healthy`.
- `GET /internal/nightshift/detection/strategies`: Known failures lists the rules that now watch the
  space's KI queries.

The Scout suite in `test/scout_nightshift_detection_discovery_off` checks the first step on one
node: with the key `false` and the engine set up, a new source and a new KI query turn on no
Discovery workflow and no rule.

### Manual check with a node that still runs Discovery

A rolling config change leaves nodes with the key `true` and `false` side by side for a while, which
the Scout suite can't reproduce. Run this once on a non-prod deployment with two Kibana nodes, A and
B, on the same cluster:

1. With the key `true` everywhere, create a source and a KI query in a test space, so the space has
   Discovery's scheduled workflows on and a rule behind the query.
2. Set the key `false` on node A only and restart it.
3. Call `_enable` for the space through node A. Wait a minute and check the space as above: it
   should read purged.
4. Restart node B. Its startup reinstalls the managed workflows and then turns Discovery off again
   in every retired or purged space.
5. Through node B, check the two scheduled workflows again. Then delete the space's source and
   create one again, so it is the space's first source, which is what turns scheduled discovery on
   while Discovery runs. Add a KI query to it and check that neither turns a workflow or a rule on.
6. Write down whether any Discovery workflow or KI rule came back on, with the node B log lines
   around its startup.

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
