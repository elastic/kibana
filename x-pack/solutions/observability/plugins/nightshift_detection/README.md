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

- `server/lib/<domain>/`: the logic. `engine/` runs a tick, `strategies/` holds what a tick runs, `signals/` and `state/` store what it finds and where it stopped, `service_account/` binds a space to its account, `workflows/` installs the managed workflows, `judge_case/` runs a signal's evidence queries and builds the case the judge reads, within a size budget. A query that returned rows is a pointer, its `id` and `query`, which the judge reads by id. The case never holds row values or column names.
- `server/agents/<agent>/` and `server/tools/<tool>/`: the Agent Builder agents and the tools they call, laid out as in `nightshift_investigations`.
- `server/utils/`: small helpers that more than one domain uses, one function per file, as in other Kibana plugins. A helper only one domain uses stays in that domain's folder.
- `server/routes/<feature>/`: one folder of routes per feature, built on `BaseEngineRoute`.
- `server/setup/bind_<feature>.ts`: the DI bindings of one feature, loaded from `server/index.ts`.

## Detection triager

The Nightshift Detection Triager (`nightshift.detection-triager`) reads one judge case and answers
it: a verdict per evidence item, whether the signal joins a candidate event, the severity, and the
title, summary, hypothesis, confidence and impact. It is registered at setup and installed in the
default space at start, only when the plugin is enabled (`xpack.nightshiftDetection.enabled`), so
it never exists by default. An install does not overwrite a user's edits to the profile.

It has two read-only tools, and a case may call them 6 times in all:

- `platform.nightshift.detection_read_case_evidence`: the rows of a `found` evidence item, each with a `row_ref` such as `E1#3`.
- `platform.nightshift.lookup_service_topology`: what the dependency map links to a name, and whether the name is in the topology.

The answer schema is `common/detection_triager_answer.ts`. Code validates it before anything uses
it (`validate_answer.ts`): a citation of an evidence id, candidate or row the case never held makes
the answer `invalid`; a refutation that cites no row of its own evidence item, a verdict on evidence without rows, a severity below
`medium` or `critical` with no cited row are corrected, and each correction is returned with the
answer. `in_topology` is written by code from the lookups, never by the model.

The instructions are `server/agents/detection_triager/instructions/detection_triager.md.text`.
Bump `DETECTION_TRIAGER_INSTRUCTIONS_VERSION` when they change: it is stored with each answer.

### Replaying signals through the triager

Nothing in the engine calls the triager yet, so `POST
/internal/nightshift/detection/_judge_case_replay` can run it. With a `triage` body it replays the
signals in the body instead of the stored ones, in the order given, and returns `{ triage }`. It
reads only, and the triager and its tools run as the calling user. The replay keeps its own events
set for the one call, apart from the engine's. nightshift-evals' triager detector calls it
with the detections Discovery reads, to compare the two on the same input.

```json
{ "triage": { "connector_id": "my-connector", "deterministic_accept": false, "signals": [] } }
```

- `signals`: at most 200 stored-shape detection signals, or 10 with `connector_id`: the route answers
  only when the replay ends, and each triager call can take up to its 120-second timeout, so a
  longer run would outlast the socket. More gets a 400 with the count. Batches are separate
  replays: events do not carry across calls, so a signal never joins an event from an earlier batch.
  A signal that is not one gets a 400.
- `detections`: instead of `signals`, the same limits: significant-events detections as stored in
  `.significant_events-detections`, the input Discovery reads, so the triager and Discovery can be
  compared on the same detections. Each becomes a signal on the rule-backed query its `rule_uuid`
  names: the query's lines in the change-point bucket (1 minute for a critical rule, else 5) are its
  evidence, the query's one linked service (else the source) its entity, and the p-value its value.
  A detection with no such query, no change-point bucket or a query that is not filter-only becomes
  no signal and is listed in `unmapped_detections` with the reason. A body takes exactly one of
  `signals` and `detections`.
- `connector_id`: the model connector the triager runs on. Without it a stub answers every case at
  the severity floor, with every verdict `inconclusive` and no join, so the path runs with no model.
- `deterministic_accept`: let an accepted candidate join with no triager call (#2075). Off by default,
  as in the engine's settings, so the triager is asked about every candidate.

Per signal: a signal that is not `breached` is skipped; a series an event already holds continues
that event; otherwise join scoring and `decideJoin` pick the candidates and the triager answers on a
`new_event` or `join` case (with `omitted_candidates` set when the ask left related events out). An
answer that joins adds the signal to that event; any other opens an event named by the answer. The
newest answer that touched an event sets its title and summary; an event's severity is the highest
any of its answers gave, so a later, lower answer does not lower it. A `refuted` signal opens
nothing. An `invalid`, `failed` or `case_failed` case is counted `unscored` with its reason and the signal opens
its own flagged event at the floor: it is never scored. A signal's `role` is ignored, and no event
is closed or reopened.

The response has `runner` (`stub` when no model ran, else `triager`), `events`, `unscored`, `decisions`, `counts`, `usage`, `gaps` and the evidence `reader` stats. `usage` sums the model usage Agent Builder reported for every runner call (`llm_calls`, `input_tokens`, `output_tokens`, `cached_input_tokens`); it is all zeros with the stub, and a call that failed before its round completed adds nothing. Each event carries the newest answer's `confidence` and `affected`, the services its answers named in `impact.affected`, each with the strongest role any answer gave it (`origin`, then `affected`, then `unknown`); a member replayed from a detection carries its `detection_id`. `decisions` holds one entry per runner call, in replay order: the candidates the case showed (event, `relation`, `via`), the status, and the join, severity and verdicts of an answered or refuted case, or the reason for an invalid or failed one. A deterministic join makes no runner call and adds no entry. `gaps`
says where the dependency map did not explain the replay: `joined_without_topology` lists joins
whose only relation was the shared source, and `not_in_topology` lists signals that name a node
the topology lacks. They are reported, not acted on.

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
