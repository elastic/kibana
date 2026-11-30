# AlertZero trails graph — design

Status: draft for approval (revision 2) · Date: 2026-11-20 · Size: project (one-week "on-week" effort)

A **trail** is what happens to a batch of alerts from detection to resolution: one alert-triage batch run, the verdicts
it reached, and what each group of alerts led to (an Investigation, a closure proposal, a review, an outcome).

## Intent and why

SOC analysts see an alert in AlertZero end up as a true positive, a false positive, "inconclusive" or in a proposal
queue, but the chain of events behind that outcome is spread over several records: the alert and its `az:*` tags, a
batch triage run, a classification sub-run, an Investigation (an `ai.conversation`), a proposal, a review run and an
outcome. Today the analyst reconstructs it by hand (the "why is there no proposal for this alert?" question took tracing
three executions and a config value).

Goal: let an analyst browse recent trails (last 24h, 7d or 30d), open one in a flyout, and read the whole chain as a graph,
including the **decision points** (for example "false positive at 0.57, below floor 0.85, so no proposal"). An analyst who
starts from a single alert gets the same flyout focused on that alert's group.

This visualises a **chain of events across records**, not a workflow definition or a single workflow run.

## Goals

1. A new standalone graph package (`@kbn/alertzero-graph`, generic code with no AlertZero imports) extracted from `@kbn/cloud-security-posture-graph`: ReactFlow nodes and
   edges with pluggable node and edge components and pluggable layout sizing.
2. A defined set of **trail node types** (the building blocks of an AlertZero trail) and **link types**, as one typed
   model shared by server and browser, including a **grouped node** for alerts that share the same path.
3. Server routes that (a) list trails in a time range, (b) summarise outcomes for the same range, and (c) resolve one
   trail into the graph model, either by batch execution id or from an alert id.
4. A **Trails** page in the `alertzero` plugin: a panel with a 24h / 7d / 30d selector and outcome tiles on top, the list
   of trails below, and a flyout with the graph for the selected trail.
5. Entry points from an alert: a "View alert trail" link from the existing AlertZero Investigation and proposal views, next
   to each listed alert, and a direct route by alert id. Both open the flyout focused on that alert.
6. Honest states: in progress, failed, skipped (branch not taken), pending creation, and unavailable (missing or
   forbidden) hops are shown as such, never as a plausible but wrong picture.

## Non-goals

- Visualising a workflow's step DAG or a single execution's steps.
- Acting from the graph (approve, dismiss, close). Nodes link out to the existing screens.
- New persistent storage. Trails are derived at read time from existing records.
- Migrating `@kbn/cloud-security-posture-graph` onto the new canvas this week (follow-up, see Approaches).
- Entry points inside the Security alert flyout, and a link written into the verdict note by the workflow (it would edit
  the managed workflow YAML).
- Other AlertZero workers (hunt, forensics, detection watch). Scope is the floor alert triage trail.
- Expanding a group into one graph node per alert (a group shows its alerts as a list inside the node; per-alert nodes are
  a stretch).

## Anti-goals (a failure even if it technically works)

- Any behaviour or visual change to the shipped cloud-security graph (flyouts, Investigations graph, their FTR tests).
- A graph that looks complete when a hop could not be resolved (silent guessing of links).
- Leaking records the user is not allowed to see: each hop is read with the user's own privileges and a forbidden hop becomes
  an "unavailable" node, not an error page or a silent omission.
- A list or tiles query that gets slower with the number of alerts in the range in a way that makes 30d unusable.

## Constraints and facts found while exploring

- `@kbn/cloud-security-posture-graph` (`x-pack/solutions/security/packages/kbn-cloud-security-posture/graph`, about 15k
  lines, `shared-browser`, private, group `security`, owner `@elastic/contextual-security-apps`) mixes generic canvas code
  with entity and event specifics: hardcoded `nodeTypes` (`entity`, `event`, `connectorGroup`, `relationship`) in
  `graph/graph.tsx`; view models built on `@kbn/cloud-security-posture-common` graph types; `graph/layout_graph.ts` (dagre,
  left to right) sized with cloud-graph constants and entity and stack-node helpers; and `GraphInvestigation` (fetching,
  filters, popovers). It has about 10 consumers in `security_solution`.
- The batch workflow (`system-security-floor-alert-triage-batch`, definition in the example conversation export) takes inputs
  `rule_id`, `rule_name`, `alert_ids` (at most 100), `autonomy` and `confidence_floor`. It tags alerts, **removes**
  `az:triage_pending` and `az:triage_exec:<execution id>` when it finishes (so that tag is not a durable link), creates the
  Investigation(s) and starts the review workflow with `workflow.executeAsync`, one review per new proposal.
- Durable links left on or near each alert: verdict tags (`az:true_positive`, `az:false_positive`, `az:inconclusive`,
  `az:model_fp`, `az:triage_failed`); `az:proposal:<rootProposalId>` and `az:triage_investigation:<conversationId>` (both
  written for a minted proposal and for a join; `az:triage_investigation` is also written for the single "home" Investigation
  when a batch has no proposal); a verdict **note** on the alert with a link to the Investigation, a link to the batch
  execution and the verdict, confidence and rationale; and the Investigation's `metadata.workflow_execution_ids` (contains
  the batch execution id).
- **A below-floor false positive** is tagged `az:inconclusive` plus `az:model_fp`, so tags alone separate "inconclusive" from
  "false positive below floor".
- **The review hop.** A proposal record (index `.kibana-proposals-000001`, fields include `proposalId`, `rootProposalId`,
  `revision`, `status`, `category`, `confidence`, `impact`, `origin`, `gate`, `conversationId`, `actionWorkflowId`,
  `actionInput.alertIds`, `expiresAt`, `createdBy`, and `workflowExecutionId`) stores the **review execution id** in
  `workflowExecutionId`. Evidence: `group_proposals_step.ts` decides whether an alert can join an open proposal by reading
  that execution and requiring `WAITING_FOR_INPUT` (only the review waits for a human); `expiresAt` is `createdAt` + 72h,
  the review's wait. To confirm in planning: that execution's `workflowId` is `system-security-floor-alert-triage-review`.
- **The review creates the proposal.** The batch only creates the Investigation and tags the alerts with
  `az:proposal:<id>`; the review raises the proposal. Between the batch finishing and the review starting there may be an
  `az:proposal` tag with no proposal record yet.
- Only confident false positives (`confidence >= confidence_floor`) become proposal candidates. Alerts in no proposal
  (true positives, inconclusive, below-floor false positives) go into the Investigation of the first proposal of the batch,
  or into a closed Investigation of their own when the batch has no proposal.
- Module boundaries: `alertzero` and the security packages are group `security`; `@kbn/alertzero-common` is `shared-common`
  and visible to both server and browser.
- The `alertzero` plugin already has pages (landing and conversations, escalations, watches, onboarding) and routes with the
  `withAlertZeroEnabled` wrapper and `ALERTZERO_API_PRIVILEGE_READ`.

## Approaches considered

- **A. Full extraction.** Move the generic canvas into a new package and have the cloud graph consume it. Cleanest end
  state, but it touches a shipped feature (about 10 consumers plus FTR coverage) and `layoutGraph` is entangled with entity
  sizing. Too much risk for a one-week project.
- **B. New canvas package, cloud graph untouched (chosen).** Create the package with pluggable nodes and layout and build the
  AlertZero trails on it. Keep the API shaped like the existing `Graph` props so migrating the cloud graph later is
  mechanical. Cost: some duplicated canvas code until that follow-up.
- **C. Reuse in place.** Add a trail node kind to the cloud graph package. Fastest, but couples AlertZero node types to the
  cloud package's types and union. Rejected.

Chosen by the requester: **B**.

## Design

### 1. New package: generic graph canvas

- Suggested id `@kbn/alertzero-graph` at `x-pack/solutions/security/packages/kbn-alertzero-graph`; `shared-browser`, group
  `security`, visibility `private`, same owner as the cloud graph package. Name and location are the builder's call.
- Extracts the **generic** pieces only: a `GraphCanvas` component (ReactFlow wrapper: pan and zoom, `interactive` and
  `isLocked`, fit-view and centering rules), dagre layout with an injected `getNodeSize(node)` and rank direction, a default
  edge with arrow markers and an edge state style (solid, dashed, highlighted), controls, minimap, and the global ReactFlow
  styles.
- Public API shaped like today's `Graph`: `nodes`, `edges`, `interactive`, `isLocked`, `showMinimap`, `children`,
  `onCenterGraphAfterRefresh`, plus new `nodeTypes`, `edgeTypes`, `getNodeSize`, `direction`.
- Does not contain entity, event, relationship or connector-group nodes, popovers, filters, `GraphInvestigation`, telemetry,
  or anything from `@kbn/cloud-security-posture-common`.
- Code is lifted from the cloud package where it is already generic (edge, markers, controls, minimap, styles) and
  re-implemented where it is not (layout sizing). Lifted files are copied, not moved, this week. Add a short README note and a
  follow-up issue to migrate the cloud graph.

### 2. Trail model (in `@kbn/alertzero-common`)

One discriminated union, `TrailNode`, and one edge type, `TrailEdge`, in a `common` module shared by server route schemas and
the browser. Every node has `id`, `type`, `status`, `title`, `timestamp?`, `href?` and type-specific `details`.

`status` is one of `completed`, `in_progress` (batch running, review waiting for a decision), `failed`, `skipped` (branch not
taken), `pending_creation` (tag exists, record does not yet), `unavailable` (missing or forbidden, with a reason).

**Grouping.** Nodes from the alerts onward are **alert-set nodes**: each carries `alertCount` and `alertIds` (a batch has at
most 100 alerts, so this is bounded) plus a `focusAlertId?` when the trail was opened from an alert. Alerts that share the same
batch, verdict, decision and Investigation or proposal have identical downstream chains, so they share one node and grouping is
lossless. A group is shown as one card with a count; its alerts are listed inside the card (expandable), and the focus alert
is highlighted in the list and along the path.

Node types (proposal; names are the builder's to refine):

| Node type | Represents | Key details | Source |
| --- | --- | --- | --- |
| `alerts` | The alerts of the batch (one node for the whole batch) | rule name and id, count, severity breakdown | batch execution inputs (`alert_ids`, `rule_*`) and the alert documents |
| `triage_sweep` | The sweep run that started the batch (optional) | execution id, status, started | only if resolvable (see open items) |
| `triage_batch` | The batch triage run | execution id, status, duration, `confidence_floor`, autonomy | workflow execution |
| `classification` | A group of alerts with one verdict | verdict (`true_positive`, `false_positive`, `inconclusive`, `no_verdict`), count, confidence range | verdict tags and `az:model_fp`; confidence and rationale per alert are loaded on demand from the verdict note |
| `triage_decision` | What was decided for that group | outcome (`proposal_candidate`, `below_floor`, `not_a_false_positive`, `failed`), the floor, and `mint` or `join` | derived from the classification, the floor and the alert tags |
| `investigation` | The Investigation conversation | conversation id, title, status, alert count | `az:triage_investigation:<id>` then the conversation |
| `proposal` | The closure proposal | proposal id, revision, status, category, confidence, expiresAt, action workflow, "opened by an earlier batch" for a join | `az:proposal:<rootId>` then the latest revision in the proposals store |
| `review` | The review run that waits for or applies the decision | execution id, status | `proposal.workflowExecutionId` |
| `outcome` | The terminal state of that group | `closed_as_false_positive`, `awaiting_decision`, `expired`, `dismissed`, `rejected`, `no_action` (true positive or inconclusive routed to an Investigation), `triage_failed` | derived from the proposal status and alert state |

Link (edge) types, always directed in the direction of time:

| Link | From to | Label |
| --- | --- | --- |
| `triaged_in` | `alerts` to `triage_batch` (via `triage_sweep` when present) | claimed and triaged |
| `classified_as` | `triage_batch` to each `classification` | classified |
| `evaluated` | `classification` to `triage_decision` | evaluated against floor |
| `recorded_in` | `triage_decision` to `investigation` | recorded in |
| `opened` | `investigation` to `proposal` | proposed |
| `reviewed_by` | `proposal` to `review` | reviewed |
| `resulted_in` | `review` or `proposal` or `investigation` (the last when there is no proposal) to `outcome` | resulted in |

Edge fields: `id`, `source`, `target`, `kind`, `label?`, `state` (`completed`, `pending`, `skipped`).

**Topology.** A trail is a small DAG that forks after the batch, by verdict and decision, and merges again at the
Investigation (alerts in no proposal go into the Investigation of the batch's first proposal). **The path from any single
alert is linear**, which is what the focus highlight follows:

- Confident false positive, minted: `alerts → triage_batch → classification(FP) → triage_decision(candidate, mint) → investigation → proposal → review → outcome`
- Confident false positive, joined an open proposal: the same shape; the `triage_decision` says "joined" and the `proposal`
  node says it was opened by an earlier batch. The `investigation`, `proposal` and `review` are the owner's.
- False positive below floor: `… → classification(inconclusive, model FP) → triage_decision(below_floor 0.57 < 0.85) → investigation → outcome(no_action)`
- True positive and inconclusive: the same, ending at `no_action`.
- No verdict or a failed batch: the batch node is `failed` and no classification node is drawn.
- A branch not taken is drawn as a `skipped` dashed edge only where it answers "why no proposal?"; no speculative future.
- Other batches' alerts that share a proposal show as a count on the `proposal` node, not as extra nodes.

### 3. Server

All routes are internal, in the `alertzero` plugin, behind `withAlertZeroEnabled` and `ALERTZERO_API_PRIVILEGE_READ`, with
bounded input schemas (`alert_id`, execution id, pagination) and the repository's route authorization conventions (see the
`api-authz` skill). Hops are read with request-scoped access where the service takes the request.

- `GET .../trails?range=24h|7d|30d&page&perPage` lists trails: batch runs started in the range, each row with rule, started
  time, status (queued, running, completed, failed), alert count, per-verdict counts and the proposal and review states. A
  row must be cheap to produce; heavier detail is left to the single-trail route.
- `GET .../trails/summary?range=24h|7d|30d` returns the outcome tiles for the panel: true positive, false positive proposed,
  inconclusive, failed, pending. It must be a single bounded aggregation, not a walk of executions; the unit (alerts or
  batches) is labelled on the tile.
- `GET .../trails/{batch_execution_id}?focusAlertId=` resolves one trail into the graph model. Resolution:
  1. Read the batch execution (status, inputs: `alert_ids`, rule, `confidence_floor`, autonomy).
  2. Load the alerts by id in one query: tags give the verdict, `az:model_fp`, `az:proposal`, `az:triage_investigation`,
     `az:triage_failed` and `az:triage_pending`.
  3. Group alerts by (verdict, decision, Investigation, proposal), read the Investigations and the proposals (latest
     revision) once per distinct id, and read each proposal's review execution from `workflowExecutionId`.
  4. Derive decision and outcome nodes with pure functions. Confidence, rationale and the verdict note's content are
     loaded on demand per alert (when a group is expanded or for the focus alert), not for the whole batch.
- `GET .../alerts/{alert_id}/trail` finds the alert's own batch execution and returns the same model with `focusAlertId`
  set. The execution link in the alert's verdict note is the primary source (it is written per alert by the run that
  triaged it). The Investigation's `metadata.workflow_execution_ids` is the fallback for an alert that minted its proposal or
  has no proposal; for an alert that **joined** a proposal it names the owner batch, so it is never used for that alert.
  Without a usable link the result is a clear "trail unavailable" response, not a guessed batch. An alert with no AlertZero
  tags returns `not_triaged`; a pending or failed alert returns the corresponding in-progress or failed single-group trail.
- Re-triage: an alert can carry several `az:proposal` or `az:triage_investigation` tags or verdict notes (inconclusive alerts
  are retried, proposals expire). The alert route builds the **latest** trail and says so on the `alerts` node ("N earlier
  triage attempts"); it never silently picks among several.
- A hop that fails (not found, retention, forbidden) yields an `unavailable` node with a reason and the trail continues from
  what is known. Pure builder functions turn already-fetched records into nodes and edges, so the model logic is
  unit-testable with fixtures and no Elasticsearch or workflow services.

### 4. UI in the `alertzero` plugin

- A **Trails** page in the existing `alertzero` app (its navigation and layout; the builder finds where a new page goes next
  to the existing ones). Modelled on the Entity Analytics home page: a panel on top, then the list, then a flyout.
- Panel: a 24h / 7d / 30d selector (default 24h) and the outcome tiles from the summary route. The range is kept in the URL.
- List: one row per trail (batch run), newest first, paginated, with rule, time, alert count, per-verdict counts and status.
  Selecting a row opens the flyout and puts the batch execution id in the URL, so it can be shared.
- Flyout: the graph on the new `GraphCanvas`, left to right. One `nodeTypes` entry per trail node type (a shared card with an
  icon, title, status badge and one or two key facts; alert-set cards also show the count and an expandable alert list), and
  `edgeTypes` for the three link states. Each node links to its source screen (Alerts page, workflow execution, Investigation,
  proposal). The focus alert, when present, is highlighted.
- Entry points: the "View alert trail" link next to each listed alert in the Investigation and proposal views under
  `public/pages/conversations`, and the direct route by alert id. A chain starts from one alert, and an Investigation or
  proposal holds many, so the link sits next to each listed alert. The builder finds where those screens list alerts; a view
  that lists none gets no link. Both open the trails page with the flyout on that alert's trail.
- Loading, error, empty-range and partially unavailable states are covered. All strings go through `@kbn/i18n`.

## Decided by the requester

- Audience: SOC analysts. Start point: the alert (as an entry point), with trails browsable by 24h, 7d and 30d.
- Approach B.
- One-week project.
- A trail is one batch run; alerts in the same batch that share a path appear in a grouped node.
- Where it lives: a panel on top (time range and outcome tiles), then a list of trails, and a flyout that opens the selected
  trail, as on the Entity Analytics page.
- Entry points from existing AlertZero Investigation and proposal screens plus the direct route.

## My calls (not yet confirmed; flagged for the requester to check)

- The panel's tiles and the list use different units (alerts for the tiles, batches for the list) if a cheap batch-level
  summary is not possible; the unit is labelled on each.
- Grouping key is (verdict, decision, Investigation, proposal), shown as a card with an expandable alert list, not per-alert
  graph nodes.
- Verdict, confidence and rationale per alert are loaded on demand, not for the whole batch.
- Surface is the `alertzero` plugin only; chains are resolved at read time; scope is the floor alert triage trail only.
- Skipped branches are drawn only where they explain a missing step.
- Authorization: the same privilege as the sibling alertzero routes, request-scoped access per hop where the service takes the
  request, per-hop failures become `unavailable`. The plan must list any hop that can only be read with an internal client.
- Re-triage: the latest trail with a visible "N earlier triage attempts" note.
- The `triage_sweep` node is dropped if the sweep cannot be resolved from the batch execution.
- Package name, location and node and link naming are suggestions.

## Left to the builder

- Exact package id, folder and owner.
- Exact node and edge component visuals within EUI and Emotion conventions.
- The precise fetch mechanism per hop (services versus internal HTTP) and the alert index and space handling.
- Test mix beyond the unit tests (component tests, and whether a Scout API test for the routes is added).
- Where the Trails page sits in the alertzero navigation.

## Open items to verify during planning (answers change the implementation, not the design)

1. **Listing trails (most important).** How to enumerate batch executions in a time range cheaply: a workflow-execution search by
   workflow id (`system-security-floor-alert-triage-batch`) and start time through the workflows management service, or the
   Investigations list. The route needs rule name and alert count per row (execution inputs). If neither is workable for 30d,
   say so and propose a bounded alternative before building the page.
2. **Summary tiles.** Whether a single aggregation over alert tags (by alert timestamp) and the proposals store (by status and
   time) gives the five tiles within a reasonable cost, and what unit each tile has.
3. **Alert to batch.** Whether batch executions can be searched by an alert id in their inputs; if so it is a better primary
   source than the verdict note for the alert route.
4. **Review execution.** Confirm `proposal.workflowExecutionId` is a `system-security-floor-alert-triage-review` execution
   and how its status maps to the proposal outcome (approved, dismissed, expired).
5. **Sweep hop.** Can the sweep execution be found from the batch execution? If not, drop `triage_sweep`.
6. **Privileges.** Which privileges are needed to read the Investigation, the proposal store and the executions, and how
   per-hop failures present (403 versus not found).
7. **Retention.** How long do workflow executions live relative to alerts? This sets how often `unavailable` appears, and
   whether 30d is realistic.
8. **Join case.** For a join, the proposal node shows the owner batch (its review execution) while the group belongs to this
   batch; make sure the trail does not name the owner's execution as this alert's batch.
9. **Fixtures.** Take the chain shapes from the batch workflow definition and the executions in
   `workflow-explanation-and-alertzero-triage (1).json` (next to `get_entity_graph_tool.ts` in
   `security_solution/server/agent_builder/tools/entity_analytics/`); it is a conversation export, not a fixture file, so each
   fixture is written by hand. Cover mint, join, below floor, true positive, pending creation, pending and failed. The
   proposal record shape is in this document.

## Rough week shape (for the plan)

1. Canvas package: extract the generic canvas, with a minimal story and tests.
2. Trail model, grouping and pure builders with fixtures, with unit tests.
3. Server: single-trail route, alert-to-trail route, then the list and summary routes (after open item 1 is answered).
4. Node and edge components, the grouped card and the flyout.
5. Trails page (panel, list, URL state) and the entry-point links.
6. Verification against a real local trail, polish and a README for the canvas package.

**Cut line if time runs short:** the summary tiles come down to counts derived from the listed trails, and the list is capped
to a recent window with pagination; the flyout, grouping and the alert entry points are not cut.

## Testing and verification

- Jest unit tests for the pure builders and grouping (every outcome in the topology list, plus unavailable hops and re-triage).
- Jest component tests for the node and edge components, the grouped card, the page states and the flyout.
- Route tests for validation and authorization. Functional coverage (Scout API or UI) is decided at request classification.
- A real-data check: ingest a false-positive and a true-positive alert locally and compare the rendered trail with the
  execution history.

## Revision 3 addendum — connector nodes and visual language (approved by the requester after live use)

The requester used the Trails page on a live stack and asked for the entity graph's visual language. This addendum is the source of truth for the final model; it reflects what was built. Decisions:

- **Connectors are nodes.** Each link of a trail is a **connector node** between its two nodes (`source → connector → target`), as the cloud entity graph does for events and relationships, and the connector is part of the **shared model** (the server emits it). Four connector kinds cover the seven link kinds: `execution` (`triaged_in`, `reviewed_by`), `verdict` (`classified_as`, `evaluated`), `record` (`recorded_in`, `opened`), `outcome` (`resulted_in`). The node is `{ type: 'connector', details: { connectorKind, linkKind, sourceId, targetId } }` with id `connector:<linkKind>:<sourceId>:<targetId>`; its `title` is the generic "Connector" and the UI ignores it: the pill label is derived from the link kind and the neighbouring nodes.
- **Edges and state.** Every logical link is two edges (`source → connector`, `connector → target`) that keep the existing edge shape, carry the link kind and the same `state`, and have no label. The state follows the target node's status: `pending` when it is `in_progress` or `pending_creation`, `skipped` when it is `skipped` (a link into a skipped node is a skipped, dashed connector), `completed` otherwise (a `failed` or `unavailable` target gives a `completed` link). The connector's status mirrors the state: `completed`, `in_progress`, `skipped`. The builder emits each connector right after its target node in `nodes`, so the order is deterministic. No edge joins two plain nodes; each connector has exactly one incoming and one outgoing edge.
- **Connector pill:** a 220x72 layout box with a 26 px pill (radius 9999, 1 px border, light primary background) holding a kind icon badge and the label. Icons: `play` (execution), `shield` (verdict), `folderOpen` (record), `checkCircleFill` (outcome). A skipped connector has a dashed border; an in-progress or pending one pulses only its border (opacity, inside `euiCanAnimate`, static under reduced motion). Arrowheads are drawn only on edges whose target is not a connector. Rank separation is 60.
- **Node look:** entity-card structure (300 px card, 12 px radius, header with a tinted 40 px icon box, title, subtitle and status badge, a two-column details grid, notes), a stacked ghost for group cards with more than one alert. Final icons and colors: `alerts` `bell` danger; `triage_batch` `play` primary; `classification` `shield` by verdict (true positive danger, false positive success, inconclusive warning, no verdict subdued); `triage_decision` `routeSplit` accent; `investigation` `folderOpen` primary; `proposal` `flag` warning; `review` `check` primary; `outcome` `checkCircleFill` by outcome (closed as false positive success, awaiting decision warning, rejected, action failed and triage failed danger, expired, dismissed and no action subdued); anything unknown `question` subdued. The plan's `securitySignal`, `checkInCircleFilled`, `compass` and `questionInCircle` do not exist in this EUI version and were replaced by `shield`, `checkCircleFill`, `routeSplit` and `question`.
- **Origin:** the `alerts` node gets the entity graph's origin ring (primary, an `aria-hidden` sibling of the card). **Pending:** `in_progress` and `pending_creation` cards get the same ring geometry in warning (amber), pulsing its opacity (static under reduced motion); a card that is both gets both rings, the pending one further out.
- **Focus path:** the walk of the focus alert runs on the links the connectors draw (connectors are transparent), and a connector is highlighted exactly when its link is on the path. **Superseded by Task 20 (below): the path is no longer highlighted.**
- **Whole-branch review changes (final model):** (1) The model has no `triage_sweep` node, no `TrailSource.sweep`, no `TrailNodeBase.href`, no `TrailSource.batch.href` and no `TrailEdge.label`: nothing produced them (the sweep hop of open item 5 is dropped, not "if resolvable"), and a shared contract must not carry unreachable branches or an unvalidated server-URL sink. (2) `unavailableReason` is a code from `TRAIL_NODE_UNAVAILABLE_REASONS` (`unrecognized_execution_status`, `unrecognized_proposal_status`, `review_not_loaded`, `review_not_found`, `review_unreadable`, `no_investigation_recorded`, `investigation_not_loaded`, `investigation_not_found`, `investigation_unreadable`, `no_proposal_recorded`, `proposals_truncated`, `proposals_unreadable`), typed `string` for forward compatibility, with an optional `unavailableDetail` (at most 64 characters, rendered raw); the UI maps codes to translated sentences and shows an unknown code raw. (3) A join is never claimed without evidence: an Investigation whose `workflow_execution_ids` is empty or absent, or malformed, counts as the batch's own; a lone string is read as one id. (4) A batch route id must be an execution of the triage batch workflow, else `not_found`. (5) The flyout and list poll every 10 s while a node or run is in progress, and the flyout words `not_found` and `forbidden` for the run on the `?trail=` path.
- **Cycle 2 (approved after live use; model changes of Task 18):** (1) A **`detection_rule` node** (id `rule`, `details { ruleId?, ruleName?, alertCount }`, status `completed`) is the first node of a trail, emitted only when the batch knows a rule id or name, joined to `alerts` by the new link kind `raised` through a fifth connector kind `detection` (eight link kinds, five connector kinds; the connector `connector:raised:rule:alerts` follows the `alerts` node). The `alerts` node stays the origin and keeps its ring; the rule node and its connector are upstream of it, so they are on every focus path. (2) **Links are solid unless skipped:** a link is `completed` whenever its target node exists, `skipped` only when the target is `skipped`; the builder no longer emits `pending`, so no connector is `in_progress` (progress is shown on the nodes by the pending ring). `pending` stays in the type unions for the generic canvas. This supersedes the "state follows the target's status" rule above. (3) **The outcome node is hidden until the outcome is final:** the builder omits the `outcome` node and its `resulted_in` link while a group's outcome is `awaiting_decision` (a review in progress, or a `pending_creation` proposal), so the trail ends at the review run or the proposal; final outcomes keep their node and link. The focus walk already ends at the last step it can resolve. Layout and the initial viewport are changed in Task 19.
- **Cycle 2, graph and card (Task 19):** (1) **Alignment:** `layoutGraph` snaps the node CENTER to the grid and derives the top-left from it (it used to snap the top-left corner, which put nodes of different heights on different center lines and made edges jog by up to ~6 px), so nodes of a straight chain share one center y and nodes of a rank share a center x. (2) **Rule card:** title is the rule name ("Detection rule" when unknown), subtitle "Detection rule", icon `radar` in primary, details "Rule ID" (first 8 characters of a long id, the full id as the tooltip, a dash when unknown) and "Alerts"; the title links to the Security rule details page (`/rules/id/<ruleId>`, built with the `getUrlForApp` helper and the `rules` deep link of the Security app; the plugin builds its Alerts links with the `alerts` deep link of the same app, and the `SecurityPageName` import already existed, so there is no new dependency); no origin ring (that stays on `alerts`). (3) **Initial view:** `GraphCanvas` takes optional `initialFitNodeIds` and `initialMaxZoom`; only the initial fit (mount and node id set changes) is centered on those nodes at no more than that zoom, while the "fit view" control still fits every node. The trails graph passes `initialMaxZoom` 0.6 and, as the nodes, the classification, decision and Investigation of the focus alert's group, else the first six nodes of the trail.
- **Cycle 2, origin only (Task 20, user decision "Origin only"):** as in the cloud entity graph, the only highlighted thing is the origin. `toCanvas` returns the ids of the `alerts` nodes as `highlightedNodeIds` (so "Center on highlighted nodes" centers on the origin, the minimap marks only it and no edge is highlighted), the origin ring is decided by those ids (a `TrailOriginContext`), cards lose the path border, `data-highlighted` and `aria-current`, and the focus path walk (`getFocusPath`) is removed. The focus alert still drives the initial view (`getFocusGroupNodeIds`) and is marked in the group cards.
- Details and tasks: `docs/superpowers/plans/2026-11-20-alertzero-trails-graph-connectors.md` (Tasks 14-17). The topology section above describes the logical links; with connectors each logical link is a connector pair of edges.
- **Task 22 (requester request after live use; final-model item): the run that created the proposal.** A proposal has two actors: the Investigation that opened it and the run of the `system-create-alertzero-proposal` workflow that created it. Live finding (read-only): the proposal's own `workflowExecutionId` run (the `review` node, a `system-create-proposal` execution) has `context.parentWorkflowId: 'system-create-alertzero-proposal'`, `context.parentWorkflowExecutionId`, `context.parentStepId: 'create_proposal'`, `context.triggeredBy: 'workflow-step'` (`context.executionChain` is telemetry lineage and is not used); the parent is a normal execution document (`workflowId`, `status` such as `waiting_for_child`, `startedAt`, `duration`, `triggeredBy`). Decisions: (1) New node type **`proposal_creation`**, a normal card node (not a group node), id `creation:<executionId>`, `status` from the execution status through the same mapper as the batch and the review (unknown status is `unavailable` with `unrecognized_execution_status`), `timestamp` the start time, `details { executionId, workflowId, executionStatus?, triggeredBy?, durationMs? }` (workflow id, trigger and parent id are cut to 128 characters, `TRAIL_EXECUTION_TEXT_MAX_LENGTH`). New link kind **`created`** (creator node to proposal), connector kind `execution` (nine link kinds, still five connector kinds); the node is emitted immediately before the proposal and its connector right after the proposal node, like every connector. The main flow is untouched (`investigation -opened-> proposal -reviewed_by-> review`). (2) The creator is resolved only from the proposal's review run, which the review reader already reads (it now also returns `creationExecutionId`, set only when `parentWorkflowId === TRAIL_PROPOSAL_CREATION_WORKFLOW_ID` and the parent id is a non-empty string of at most 128 characters); any other or missing parent means no creator node and no error. The creator runs of all proposals are then read in one call (new narrow client method `getExecutionsByIds`, a space- and caller-scoped `searchExecutionsView` with an `ids` query: list items, no `context`); the list route gains no per-row read. (3) Failure never fails the trail: the node is drawn with `creation_not_found` when the run is not returned (missing, or not visible) and `creation_unreadable` on a read error; a 403 follows the review read (also unreadable). Proposals that share a creator run share one node with one `created` connector each; each proposal resolves its own creator from its own review run. (4) UI: card titled "Proposal creation", subtitle the translated workflow name ("Create AlertZero proposal", raw id as tooltip), cells Status, Started, Duration (hours from 60 minutes), Triggered by; links to the run in the Workflows app under its own workflow; icon `plusCircle` and color `accentSecondary` (no other node type uses it); pill "Created"; `waiting_for_child` counts as in progress in the UI status grouping, as on the server. It is not an origin and the initial fit nodes are unchanged. Layout: the creator is a source feeding the proposal, so dagre ranks it with the Investigation, just before the proposal (verified in a unit test). (5) Known approximation: a proposal raised by the Rule Coverage worker has the same chain but no alert, so it has no alert trail; its creator is never drawn.
- **Task 22 follow-up: the review link is data-driven.** The `review` node used to link under the constant `TRAIL_REVIEW_WORKFLOW_ID` (`system-security-floor-alert-triage-review`) although its run is a `system-create-proposal` execution, so the link opened the wrong workflow page. The `review` node details now carry `workflowId` (read by the review reader from the execution document, cut to 128 characters, absent when the document has none), the UI links under it and shows no link without it, and `TRAIL_REVIEW_WORKFLOW_ID` is removed from `@kbn/alertzero-common` (nothing else used it).
