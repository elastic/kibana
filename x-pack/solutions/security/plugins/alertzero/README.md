# AlertZero plugin (`@kbn/alertzero-plugin`)

Security Watch investigation queue and catalog behind the `securitySolution:enableAlertZero` advanced setting.

## Enablement

### Deployment defaults

In stateful deployments (including ECH) AlertZero and its runtime dependencies are **on by default**, so no `kibana.yml` changes are needed. Users turn AlertZero on per space with `securitySolution:enableAlertZero` (below) and then go through onboarding.

In serverless, `xpack.alertzero.enabled`, `xpack.proposals.enabled` and `xpack.agenticInvestigations.enabled` default to `false`. `config/serverless.security.complete.yml` turns all three on, so AlertZero is available only in the Security **Complete** tier.

### Runtime dependencies

AlertZero's upgrade and access-denied screens can load when Agent Builder, Proposals, or Agentic Investigations is disabled. These plugins are optional dependencies of the shell, but all three are required to run the feature. Their enablement flags are `xpack.agentBuilder.enabled`, `xpack.proposals.enabled` and `xpack.agenticInvestigations.enabled`.

When a runtime dependency is absent, AlertZero does not register its managed-workflow owner or start feature services. Eligible users see an unavailable screen and the APIs return 503. An insufficient subscription still shows the appropriate upgrade gate first.

### Two independent gates, with different scopes and different jobs

### `securitySolution:enableAlertZero` — the user-facing, per-space gate

A namespace-scoped Kibana advanced setting (default `false`), registered by this plugin in `server/ui_settings.ts`. Turn it on in **Stack Management → Advanced Settings** for the space you want AlertZero in, or pin it for a whole deployment:

```yaml
uiSettings.overrides:
  securitySolution:enableAlertZero: true
```

It controls three things, and both enabling and disabling take effect live. The setting is still registered with `requiresPageReload: true`, so Advanced Settings prompts for a reload, but none of the surfaces below needs one:

| Surface | When off |
|---------|----------|
| Browser app `/app/alertzero` | Registered but `AppStatus.inaccessible`; every page renders core's "Application unavailable" |
| Security solution navigation and Classic navigation | AlertZero nodes disappear — core empties `visibleIn` and `deepLinks` for an inaccessible app, and chrome drops nav nodes whose link has no nav link. The navigation trees hold no check of their own. The Classic nav lists AlertZero's pages as deep links, like Security's own entries, and the Security app's Classic side nav shows its AlertZero entry only while those deep links are in the Classic nav |
| HTTP `/internal/alertzero/*` | `404`, via the `withAlertZeroEnabled` wrapper on every route |

AlertZero is available in spaces with the Security solution view and in Classic spaces. In a space with another solution view (Observability, Search), the setting is not listed in Advanced Settings, every route returns `404` whatever the setting's value, and a direct URL shows an explanation instead of the app. Serverless projects have no spaces with a solution view, so this check does not apply there.

The Agent Builder conversation template UI for investigations and escalations (the details flyout and its tabs) is **not** gated by this setting. The `agenticInvestigations` plugin registers it whenever Agent Builder is available, so the flyout is the same in every space and every solution. See the agentic investigations README, "Template UI and gating".

### `xpack.alertzero.enabled` — the deployment kill switch

A plugin config flag, defaulting to `true` in stateful deployments and `false` in serverless. It is *not* the user-facing toggle; it is a deployment-level gate that must be on for AlertZero to register anything. Turning it on or off requires a restart. To turn AlertZero off for a whole deployment:

```yaml
xpack.alertzero.enabled: false
```

- **`xpack.alertzero.enabled`** — deployment-level plugin gate (default `true` in stateful, `false` in serverless). When false, the plugin registers no app, routes, or features; Security nav nodes for AlertZero are omitted automatically.

AlertZero reads live data only. To work on the UI without waiting for Workers to produce proposals, seed the queue with `scripts/seed_proposal_attachments.sh`, which writes real proposal documents and Agent Builder conversations into your local stack.

Everything in the table below is skipped when it is off — including registration of the advanced setting itself, which is why `withAlertZeroEnabled` can never read an unregistered key.


### Subscription and authorization

UI and HTTP API access additionally require:

- ECH: an available, active license supporting Enterprise.
- Serverless: the **Security** product's **Complete** tier. Security Serverless supplies this entitlement through `setServerlessTierAvailable` on the server setup and browser start contracts. Other products' Complete tiers do not qualify.
- AlertZero **Read** to view content and **All** for AlertZero-owned write actions, such as worker settings. Changing a worker also requires the `manage_security` cluster privilege; enabling or disabling one also requires Workflows managed-workflow update access.

An insufficient subscription or missing AlertZero Read access removes AlertZero navigation and deep links while keeping direct URLs mountable for the environment-specific upgrade or access-denied screen. The queue additionally requires **Proposed Actions Read** (`proposals`); without it, the queue shows a gate naming the missing privilege before requesting queue data. This additional privilege does not affect navigation visibility or access to worker settings. AlertZero Read-only users cannot edit worker settings. Proposal approval, dismissal, and revision are governed by **Proposed Actions All/Manage**, independently of AlertZero Write. An approved action runs as the approver, so they also need the action's own privileges (for example Alerts All or Rules All). The revision tool still checks the per-space AlertZero setting. The application boundary prevents feature content from mounting until access is resolved and responds to license changes.

Every AlertZero HTTP route uses `withAlertZeroEnabled` to check the per-space setting and subscription before running its handler, alongside declarative read/write authorization. Setting-off requests return 404 for otherwise authorized callers; subscription and authorization failures return 403.

Both AlertZero attachment renderers in Agent Builder also observe availability after registration. Losing eligibility unmounts their content and stops active query observers; restoring eligibility shows the content again. Stored attachments and the authorization of their underlying shared APIs are unchanged.

None of this gates the investigation and escalation details flyout. The `agenticInvestigations` plugin registers that flyout regardless of the subscription, the setting and `AccessBoundary`; its write actions follow the Agentic Investigations UI capabilities or API privileges, and its proposed actions the Proposed Actions privileges. AlertZero grants no investigation or escalation privileges: reading investigations, and managing them (assign, change status, close), requires the Agentic Investigations feature (Read or All with the "Manage investigations" sub-feature), and viewing or managing escalations requires its "View escalations" or "Manage escalations" sub-feature privilege. Roles that need them are granted them directly, including the service accounts of the Alert Triage, Attack Discovery, Threat Hunt, Endpoint analysis, Rule Tuning and Rule Coverage workers. Manage investigations is a common baseline on every worker role. Alert Triage, Attack Discovery and Threat Hunt attach impact, Endpoint analysis closes investigations, and a missing grant silently skips impact.

AlertZero's own queue and escalations pages gate every investigation and escalation action on the Agentic Investigations UI capabilities alone (`useAlertZeroInvestigationsCapabilities`). The queue's impact pills and entity filter need `readInvestigations`; without it the queue skips those requests and shows a callout naming the missing Agentic Investigations Read privilege.

These availability checks gate **UI and API access only**. They do not stop, disable, or unschedule background work when a subscription changes.

### Worker lifecycle

Workers install when a user enables one or saves settings on one. There is no Watch-level enablement switch. Disable leaves the per-space Worker document and its settings in place. The only bulk cleanup is turning `xpack.alertzero.enabled` off and restarting — AlertZero then stops registering as a managed-workflow owner and orphan cleanup force-deletes its documents across every space. Turning the *advanced setting* off does **not** trigger cleanup; it only hides the surfaces.

Managed-workflow ownership remains registered when optional runtime dependencies are missing, so their absence does not cause installed AlertZero workflows to be deleted as orphans.

Each Worker runs as its own `alertzero_<worker>` service account. AlertZero creates the account from the browser, with the admin's privileges, when a Worker is turned on without one, and reuses existing accounts without changing them. The account gets a built-in role, which users can't edit or delete and which updates with each release. AlertZero never creates a role: it checks that the built-in role exists, and a Worker whose role is missing fails to turn on with an error naming the role. The role's name depends on the deployment:

- **Stateful (self-managed and Elastic Cloud Hosted):** the Elasticsearch reserved role `alertzero_<worker>`, named like the account.
- **Serverless:** the predefined role `_alertzero_<worker>`. Predefined role names must start with `_`. It is defined in `elasticsearch-controller` (`internal/config/roles/security.yaml`) and mirrored in `kbn-es` (`serverless_resources/project_roles/security/roles.yml`) and Security Solution's Serverless roles.

`WORKER_SERVICE_ACCOUNT_NAMES` and `getWorkerRoleName` in `@kbn/alertzero-common` give each Worker's account and role name. The roles' privileges live outside Kibana: in Elasticsearch (`KibanaOwnedReservedRoleDescriptors`) for stateful, and in elasticsearch-controller for Serverless, with its Kibana mirrors. Changing a Worker's privileges means updating both, plus the mirrors.

The Worker's child workflows run as the same account. Every `workflow.execute` and `workflow.executeAsync` call in a Worker's chain sets `run-as-mode: inherit` and names the child by a literal `workflow-id`. Inheritance requires a literal id, and the step input schema ignores unknown keys, so a misspelled `run-as-mode` silently runs the child as the original caller. Action workflows are the exception: proposals start them by a templated id, so they keep the default identity. `service_account_inheritance.test.ts` enforces both rules.

Inheritance needs a parent that runs as a service account. Running a child workflow such as a review or sweep by hand fails at its first child call, so run the Worker instead. The Attack Discovery pipeline that `security.attack-discovery.run` starts is a known gap: its alert retrieval, generation and validation workflows still run as the user who enabled the Worker, because the step starts them from code. The step itself runs as the Worker's account, so its generation events are attributed to that account and tagged, and every user in the space with access to Attack Discovery sees them in the generations view. The Attack discoveries it persists are attributed to the user who last enabled the Worker or saved its settings.

**Known limitation (MVP):** AlertZero does not detect or repair a Worker whose service account was deleted (built-in roles can't be deleted). If the account is deleted (Kibana only allows this with force while Workers are bound to it), the Worker's runs fail until it is re-bound to a new account through the worker API (`PATCH /internal/alertzero/workers/{workerId}` with a new `settings.serviceAccountId` and the Worker's current `settingsRevision`). Detecting and repairing this is planned post-MVP.

To inspect a Worker's installed managed workflow — its rendered YAML, triggers, and executions — in the Workflows UI, also set:

```yaml
uiSettings.overrides:
  workflows:ui:showManagedWorkflows: true
```

This is optional. AlertZero's own Watch pages work without it; it only affects what the Workflows UI lists (default `false`).

### When the kill switch is off (`xpack.alertzero.enabled: false`) — no production pollution

| Surface | Behavior |
|---------|----------|
| `securitySolution:enableAlertZero` | Not registered (absent from Advanced Settings) |
| HTTP `/internal/alertzero/*` | Not registered |
| Kibana feature / privileges | Not registered |
| Browser app `/app/alertzero` | Not registered (nav links to `alertzero` / `alertzero:*` are removed by chrome) |
| Managed workflow **owner** | Not registered (`registerManagedWorkflowOwner` skipped) |
| Managed workflow initialization | Not called |
| Telemetry event types (`alertzero_*`, see [`server/telemetry/README.md`](server/telemetry/README.md)) | Not registered (`core.analytics.registerEventType` skipped) |
| Browser telemetry event types (`alertzero_ui_*`, see [`public/telemetry/README.md`](public/telemetry/README.md)) | Not registered (`core.analytics.registerEventType` skipped in the browser too) |
| Workflow step `alertzero.reportWorkerOutcome`, the only emitter of the `alertzero_ad_worker_*` run events and the Worker Investigation-close event (see [`server/step_types/report_worker_outcome/README.md`](server/step_types/report_worker_outcome/README.md)) | Not registered, server or browser (`registerStepDefinition` skipped) |
| Leftover installed Worker documents | Global Workflows orphan cleanup removes docs whose owner is unregistered |

With the kill switch on but the advanced setting off, the Kibana feature privileges *are* registered — `features.registerKibanaFeature` cannot be scoped per space — so the `alertzero` read/write privileges appear in the Roles and Spaces pickers regardless of the per-space toggle.

Definitions still exist in `@kbn/workflows/managed` (code registry only). Worker definitions are **not** installed into `.workflows-*` until a user enables that Worker or saves settings on it. AlertZero startup installs only the three global rule workflows before `ready()` reconciles already-installed dynamic documents.

The only always-on cost of a soft flag is the tiny public plugin entry bundle (~page-load limit); it registers nothing when disabled.

### Live data mode (default)

Real data is served by default. Keep these in mind when running AlertZero in shared or production environments:

- Watch reads require only `alertzero_read`; AlertZero owns the catalog projection and its managed definitions. Recent-run enrichment soft-fails when execution history is unavailable.
- Settings writes (autonomy, schedule, extras) require `alertzero_write`; managed install is requestless, so the AlertZero route is the authorization boundary for those fields.
- Enable/disable also requires Workflows `workflowsManagement:update` **and** `workflowsManagement:managed:update`. `workflows:all` does **not** include `workflow_update_managed` — that sub-feature must be granted explicitly.
- Autonomy and enablement are durable per Worker. There is no Watch-owned settings write path.
- Enabling a Worker is refused while the space has no AI model to run it on: no LLM connector and no Elastic Managed LLM (EIS), or "use only the default connector" is on with no default set. Every Worker then reports `blockingReasons: ['no_model']`, its switch can't be turned on, and `PATCH enabled: true` returns a 400. The stored `enabled` value is never changed, and switching a Worker off or saving its settings still works. Adding any chat connector, or running `node scripts/eis.js` against a running stack, unblocks it.

### Skills projection

Skills are only projected from real data. At startup, AlertZero provisions the required Agent Builder agent in every space that has an installed watch before `ready()` runs reconciliation, so skills resolve correctly in non-default spaces on first request.

There is no skills route. Skills ride along on each Worker returned by `GET /internal/alertzero/workers`, projected per space from live workflow definitions:

- Each `ai.agent` step in a workflow's YAML contributes the skills it can invoke. The projection walks all step branches (if/else, cases, parallel branches) so nested agent steps are found.
- If the step has a `configuration_overrides.skill_ids` list those IDs are used, even when the step's agent-id cannot be resolved from Agent Builder. Otherwise the agent's own `configuration.skill_ids` are used, plus any `baseConfiguration.skill_ids` from its type.
- Results are cached per space with a 5-minute TTL. The cache is invalidated immediately after any watch enable, disable, or settings write so the next read reflects the current list of projected skills.

## Chrome strategy (PR1)

AlertZero is a **standalone Security-category app** (`/app/alertzero`) that **uses platform Kibana chrome**:

- Does **not** hide the Kibana top header (search, help, AI Agent, user menu)
- Does **not** render a custom left rail or Tour/Help/user utilities
- Slots Throughline-ordered destinations into the **Security solution nav** (ESS + serverless trees)
- Platform footer stays as on Security `main`: Launchpad, Developer tools, Settings / stack management, collapse
- **Discover** uses the platform `{ link: 'discover' }` destination (real `/app/discover`)
- **Dashboards** uses Security’s real dashboards destination (same Throughline slot; no AlertZero stub)
- **Chat** is Agent Builder's own conversation page; AlertZero links out to it rather than hosting it
- Watches keeps a **content-area** secondary nav (Workflows / Skills / … stubs)

## Routes

| UI route | Purpose |
|----------|---------|
| `/app/alertzero` | Brief — Investigation queue |
| `/app/discover` | Real Discover (via Security / AlertZero nav Discover item) |
| `/app/security/dashboards` | Real Security dashboards (via Throughline Dashboards item) |
| `/app/alertzero/watches` | Watch catalog (`system-security-watch-*`) |
| `/app/alertzero/watches/:watchId` | Watch detail |
| `/app/alertzero/watches/workflows` … `/guardrails` | Watches section stubs |
| `/app/alertzero/trails` | Trails: batch runs and what their alerts led to (see [Trails](#trails)) |

An investigation has no route of its own: it is a templated Agent Builder conversation, so its
details open in Agent Builder's conversation flyout (`?selectedConversationId=` on the queue) and
its chat opens at `/app/agent_builder/agents/{agentId}/conversations/{id}`. The flyout UI is
registered by the `agenticInvestigations` plugin; AlertZero's queue pages import its shared hooks,
signals, query client and modals from `@kbn/agentic-investigations-plugin/public`.

### Security left-rail order (when `securitySolution:enableAlertZero` is on)

**AlertZero → Discover → Dashboards → Escalations → Watches → Trails**, then the rest of Security’s existing destinations (including the platform **More** overflow — not an AlertZero stub).

### Internal API (`/internal/alertzero/*`)

| Method | Path |
|--------|------|
| GET | `/internal/alertzero/watches` |
| GET | `/internal/alertzero/watches/{watchId}` |
| GET | `/internal/alertzero/workers` |
| PATCH | `/internal/alertzero/workers/{workerId}` |
| GET | `/internal/alertzero/skills` |

OpenAPI → Zod schemas live in `@kbn/alertzero-common`. Regenerate with:

```bash
cd x-pack/solutions/security/packages/kbn-alertzero-common
pnpm openapi:generate
```

## Trails

A **trail** is one run of the alert triage batch workflow (`system-security-floor-alert-triage-batch`) and
what its alerts led to: the detection rule that raised them, the verdict groups, the confidence-floor decision for
each group, the Investigation and proposal that came out of it, the review run, and the outcome once it is final. The
Trails page answers "what happened to this alert?" without opening workflow executions, conversations and proposals
one by one.

Trails are read-only and computed on request from existing records (workflow executions, alerts, Investigation
conversations and proposals); nothing is stored. Verdicts, confidences and rationales come from the batch run's
`classify_alerts` step output, not from alert notes.

### Trail routes

All four are internal routes (`/internal/alertzero/trails*`, version `1`) and need `alertzero_read`. Those that read
the proposals service also need the proposals read privilege. The proposals service reads as the internal user, so
that route privilege is the only gate on proposal data; executions, alerts and Investigations are read as the caller.

| Method | Path | Privileges | Returns |
|--------|------|------------|---------|
| GET | `/internal/alertzero/trails?range=&page=&perPage=&verdict=` | `alertzero_read` | Batch runs started in the range, newest first (`range`: `24h` default, `7d`, `30d`; `page` max 200, `perPage` max 50). With `verdict` (`true_positive`, `false_positive` or `other`) only the runs of that group among the newest `MAX_TRAIL_VERDICT_SCAN` runs, and the response also carries `verdictTotals` (runs per group) and `truncated` |
| GET | `/internal/alertzero/trails/summary?range=` | `alertzero_read` + proposals read | Alerts in the range counted by triage outcome tag (the `az:` verdict tags and the triage-failed tag, by alert `@timestamp`), plus the number of pending proposals |
| GET | `/internal/alertzero/trails/batch/{batch_execution_id}?focusAlertId=` | `alertzero_read` + proposals read | The trail of one batch run; the optional `focusAlertId` is the alert the trail is opened for (it marks that alert in its group cards and picks the initial view). An execution of another workflow (a review run id, for example) is `not_found` |
| GET | `/internal/alertzero/trails/alert/{alert_id}` | `alertzero_read` + proposals read | The trail of the batch run that triaged the alert, with that alert as the focus |

List rows are derived from each run's step output plus one alerts read (rule name, alert count, verdict counts).
`getExecutionInputs` (confidence floor, rule, autonomy) reads one execution's inputs, only when a single trail is
built. The batch and alert routes answer with a `TrailResolution`: either `{ kind: 'trail', trail }` or
`{ kind: 'unavailable', reason }` (`not_found`, `not_triaged`, `pending`, `failed`, `forbidden`) with HTTP 200. Errors
the services rethrow are mapped: `InvalidStartedAfterError` is 400, a forbidden read 403, any other error 500 with a
fixed message (the error text is only logged); request schema violations are 400. A route answers 503 when a
dependency is missing: the list needs workflows management, the
summary needs the proposals plugin, and the batch and alert routes need both.

### Mapping an alert to its batch run

An alert is mapped to its batch run by an exact, bounded scan, never through an Investigation (an Investigation
can be shared by several batches, so it cannot name the alert's own run). Starting at the alert's `@timestamp`,
the batch workflow's runs are read oldest first, 4 pages of 25 runs, and a run matches when the alert id appears in
its `classify_alerts` step output. When several runs match, the latest one is the trail and `earlierAttempts`
counts the others. Limits:

- Workflow execution retention applies: an alert triaged before the oldest retained run is `unavailable`
  (`not_found`), never matched to a guessed run. The exception is an alert tagged `az:triage_pending` or
  `az:triage_failed`, which resolves to `pending` or `failed`. An alert without a usable `@timestamp` skips the scan
  and resolves from its tags the same way.
- The scan covers 100 runs: with more runs after the alert, it can read as `not_found` and `earlierAttempts` can
  undercount.
- A running batch, or one whose `classify_alerts` step failed, has no step output yet: it resolves from the alert's
  `az:` tags to `pending` or `failed`. The scan reads only the verdict ids and counts of each run's output.
- A joined alert (its proposal was opened by another batch) shows its own batch; the proposal node is flagged
  `openedByEarlierBatch`, with no link to that batch. A join is claimed only on evidence: an Investigation that lists
  no execution id (or a lone string is read as one id) counts as the batch's own.

### Nodes and links

Types are in `@kbn/alertzero-common` (`trails/trail_types.ts`). Every node has a `status` (`completed`,
`in_progress`, `failed`, `skipped`, `pending_creation`, `unavailable`); a hop that cannot be read becomes an
`unavailable` node and the rest of the trail still renders. The node's `unavailableReason` is a code, never prose
(`TRAIL_NODE_UNAVAILABLE_REASONS`, such as `investigation_unreadable`, `review_not_loaded`, `creation_not_found` or
`evidence_unreadable`, or `investigation_details_unreadable` and `investigation_details_not_loaded` on the details of an
Investigation), with an optional short
`unavailableDetail` (the raw status text of an `unrecognized_*` code). The UI maps each code to a translated sentence
and shows a code it does not know as it is.

The table lists the logical flow. Each link in it (`kind`) is drawn as a `connector` node between its two nodes; the `evidence` note is the one node that is not on this flow and has no connector.

| Node `type` | Represents | Link into it (`kind`) |
|-------------|------------|-----------------------|
| `detection_rule` | The detection rule that raised the alerts (`ruleId`, `ruleName`, `alertCount`); emitted first, only when the batch knows a rule id or name | none (start) |
| `alerts` | The alerts of the batch, by rule and severity; the origin of the graph | `raised` from `detection_rule` (none without a rule) |
| `triage_batch` | The batch run (duration, floor, autonomy) | `triaged_in` from `alerts` |
| `evidence` | What the alert analysis gathered before it classified the alerts (see [The evidence of a run](#the-evidence-of-a-run)); id `evidence`; emitted for a completed batch only, always (`unavailable` with a reason when it cannot be read); a side note of the batch, not a step | `context` from the batch (one edge, no connector) |
| `classification` | One verdict group (`true_positive`, `false_positive`, `inconclusive`, `no_verdict`) | `classified_as` from the batch |
| `triage_decision` | The floor decision for a group (`proposal_candidate`, `below_floor`, `not_a_false_positive`, `failed`), `mint` or `join` | `evaluated` from the classification |
| `investigation` | The Investigation conversation that holds the proposal, with what it recorded: the stored summary, the affected entities and the activity (see [What an Investigation recorded](#what-an-investigation-recorded)) | `recorded_in` from the decision |
| `proposal` | The proposal (latest revision, `rootProposalId`, status, expiry) | `opened` from the Investigation |
| `proposal_creation` | The run of the workflow that created the proposal (`system-create-alertzero-proposal`): `executionId`, `workflowId`, `executionStatus`, `triggeredBy`, `durationMs`; id `creation:<executionId>`; emitted right before the proposal, only when the proposal's review run names it | `created` from this node into the proposal (a source: nothing links into it) |
| `review` | The proposal's own run (its `workflowExecutionId`; a `system-create-proposal` execution): `executionId`, `executionStatus` and `workflowId`, the workflow id of its execution document (cut to 128 characters, absent when the document has none) | `reviewed_by` from the proposal |
| `outcome` | The final end state of a group (`closed_as_false_positive`, `expired`, `dismissed`, `rejected`, `action_failed`, `no_action`, `triage_failed`); not emitted while the proposal awaits a decision | `resulted_in` |
| `connector` | One link, as a node: `details` hold `connectorKind`, `linkKind`, `sourceId` and `targetId` | `source -> connector -> target` |

Every logical link is two edges, `source -> connector` and `connector -> target`, so no edge of a link joins two plain nodes;
the one `context` edge of the evidence note (`batch -> evidence`, kind `context`, state `completed`) is the exception,
since a note is not a link. Both edges of a link carry the link `kind` and a `state`, and the connector's `status` mirrors that state. Links are solid
unless skipped: the state is `skipped` when the target is `skipped` and `completed` whenever the target node exists,
even while it is `in_progress` (the node shows the progress). The builder never emits a `pending` state, so no
connector is `in_progress`; `pending` stays in the type for the generic canvas. The outcome node, and its
`resulted_in` link, are left out while a group's outcome is `awaiting_decision` (a review in progress, or a proposal
the review has not created yet), so the trail then ends at the review run or the proposal. The builder emits each
connector right after its target node, with the id `connector:<linkKind>:<sourceId>:<targetId>` (so the connector of a
`created` link follows the proposal node). A connector carries
the generic title "Connector" and no label; the UI
derives the pill label from the link kind and the neighbouring nodes.

| `connectorKind` | Link kinds | Pill label (UI) |
|-----------------|------------|-----------------|
| `detection` | `raised` | "Raised" |
| `execution` | `triaged_in`, `reviewed_by`, `created` | "Triaged by run", "Reviewed by run", "Created" |
| `verdict` | `classified_as`, `evaluated` | "Classified: {verdict} ({confidence range})", "Evaluated vs floor {floor}" |
| `record` | `recorded_in`, `opened` | "Recorded in Investigation", "Proposed" |
| `outcome` | `resulted_in` | "Resulted in" |

#### The run that created a proposal

A proposal has two actors: the Investigation that opened it (`opened`, the main flow) and the run of the workflow that
created it (`created`). The main flow is unchanged: `investigation -opened-> proposal -reviewed_by-> review`, and the
`review` node is still the proposal's own `workflowExecutionId` run (a `system-create-proposal` execution). The creator
is resolved from that review run, with no extra read of it: the run's `context.parentWorkflowId` must be
`system-create-alertzero-proposal` (`TRAIL_PROPOSAL_CREATION_WORKFLOW_ID`) and `context.parentWorkflowExecutionId` a
string of at most 128 characters; any other parent, or none, means no creator node for that proposal (and no error).
`context.executionChain` is telemetry lineage and is not used. The creator runs of all proposals of a trail are then
read together in one call (`getExecutionsByIds`, scoped to the space and the caller like the other execution reads);
a list row costs no such read. The node's `status` goes through the same execution status mapper as the batch and the
review (`waiting_for_child` is `in_progress`; an unknown status is `unavailable` with `unrecognized_execution_status`),
and its `timestamp` is the start time. Two proposals created by the same run share one `proposal_creation` node (its
id is the execution id) with one `created` connector each.

Failure never fails the trail, and follows the review and Investigation pattern: a creator id that is known but whose
run is not returned (missing, or not visible to the caller) draws the node with `creation_not_found`; a failed read, a
403 included (as for the review read), draws it with `creation_unreadable`.

#### The evidence of a run

The `evidence` node is what the classifier was given, so an analyst can see what a verdict rested on. It is a
**side note of the triage run, not a step of the trail**: the spine stays `batch -classified_as-> classification`, and
the note hangs off the batch by one `context` edge with no connector node (there is no `gathered` link). It exists
only for a **completed** batch: a batch that is in progress, failed or skipped has no evidence node, and a completed
batch with no alerts has one with an empty alert list. It is read without a model call, a new route or a write, with
the viewer's own privileges: the batch's `classify_alerts` record names the classify run (`state.executionId`, the
`system-security-alert-analysis` workflow), whose recorded `data.set` steps (rule metadata, global prevalence, noise
signal, close history, related-alert summary and the host and user entities) are read in one search, and the alert
documents already read for the trail give a fixed list of curated fields per alert. The step ids must exist in the
managed `alert_analysis_workflow.yaml` (a drift test pins them). **Nothing is read from the prompt text** or from any
model output: only the recorded step outputs and the alert documents.

Details (all optional but `alerts` and `alertCount`): `rule` (`name`, `severity`, `type`, `description`), `prevalence`
(`totalAlerts`, `uniqueSources`, `uniqueActors`, `topSources`), `noise`, `closeHistory` (`totalClosed`,
`falsePositives`, `reasons`), `entities` (`id`, `name`, `type`), `alerts` (per alert its curated `fields`, and the
related-alert `relatedCount` and `relatedSummary`), `alertCount` (the number of the batch's alerts found in the alerts index, as on the Alerts node) and
`truncated`. A step that is missing, or whose output has another shape, leaves only that piece absent; the node
is still `completed` with the rest. An absent value is absent: the UI never shows "none" or 0 for it.

Bounds (`TRAIL_EVIDENCE_BOUNDS` in `@kbn/alertzero-common`; the server cuts to them, a test pins each value): at most
100 alerts (`truncated` is set when the batch has more), 10 curated fields per alert (`TRAIL_EVIDENCE_FIELDS`:
event code, action and category, user name, host name, process executable and command line, source IP, cloud
provider and region), each value at most 120 characters (a longer value is cut to its first 119 characters and a single
"…", so a cut text is never read as a complete one; one of exactly 120 is left whole), 5 `topSources`, 5 close `reasons` and 10 `entities`. All of
it is text from alerts and runs: it is only ever shown as plain text (no markdown, HTML or links built from it).

Failure never fails the trail: the node stays in the graph, `unavailable`, with one of three reason codes, so the
shape of the graph does not depend on permissions. `evidence_not_recorded`: the batch has no classify run (a
never-recorded hop, listed neutrally in the Summary and never a "could not be read" notice); `evidence_not_found`: the
classify run has no step records left (retention); `evidence_unreadable`: the read
failed, a 403 included. An alert with no document in the alerts index gets no fields.

#### What an Investigation recorded

The `investigation` node carries, besides its conversation id, alert count and status, what its conversation recorded, so
an analyst can read it without leaving the trail. Nothing is generated and nothing is written: it is read-only, with no
model call. All the fields are optional, and an absent field is absent (the UI never shows "none" or 0 for it):

- `summary` and `updatedAt`: the summary stored on the conversation (`metadata.summary`) and the conversation's last
  update (`updated_at`, ISO). They come from the conversations `bulkGet` the trail already does for every Investigation,
  so they cost no extra read. The summary exists only once a proposal exists, and it is the **only model-written text**
  of a trail: the UI always shows it under the fixed label "Written by a model and updated as notes are added", with
  "Conversation last updated <date and time>". It can change while a trail is open; the trail shows what it read.
- `entities`: the affected entities (`id`, `name`, `type`), from the current version of the hidden
  `investigation_impact` attachment of the conversation.
- `activity`: `eventCount` (all the recorded events) and `events` (the latest ones, oldest first). An event is
  `{ id, kind, time, author?, text?, tools?, attachmentType? }` with `kind` `message` (a user or agent message, `author` the
  display name), `agent_round` (a finished round of the agent: the first line of its response and the names of the tools
  it called) or `attachment` (a non-hidden attachment that was added: its type and description). Anything else in the
  timeline, and hidden attachments, are not events.
- `detailsUnavailableReason`: why `entities` and `activity` are absent when the conversation could not be read in full.
  `investigation_details_unreadable`: the `get` failed or was refused; `investigation_details_not_loaded`: the
  Investigation is beyond the read cap below. The node stays `completed` with its status and `summary`: a failed details
  read is not a failed hop, so the Summary does not count it as a part of the trail that could not be read.

The entities and events need `ConversationPublicClient.get`, which requires converse access and can be refused where
`bulkGet` worked. It is read once per Investigation (an Investigation shared by several groups, or joined from an earlier
batch, is read once and is one node), in parallel, for **at most 10 Investigations per trail**, with the caller's own
request-scoped conversations client, and it fails soft. A viewer without converse access gets the card with its status and
stored summary, and no entities or activity.

Bounds (`TRAIL_INVESTIGATION_BOUNDS` in `@kbn/alertzero-common`; the server cuts to them on every path, a test pins each
value): summary 600 characters, 10 entities, 20 events carried, event text 200 characters (the first line of the
recorded text), 5 tool names per agent round and 10 Investigations read per trail. A cut value ends with a single "…", its total
length within the cap. All of it is text from conversations (written by people, agents and models): it is only ever
rendered as text nodes, never as markdown, HTML or a link.

Decision and outcome nodes carry the group's `groupId`; decisions also carry `proposalId`, proposal nodes
`rootProposalId`. The UI uses those ids, not node ids, to find the group of the focus alert for the initial view.

### UI

- **Trails page** (`/app/alertzero/trails`, left-rail entry after Watches): a range selector (kept in the URL), five
  tiles (true positive, false positive, inconclusive, failed, pending proposals), a caption explaining that each row
  is one triage run, and the runs in three collapsible panels, each a data grid (`trail_runs_panel.tsx`,
  `trail_runs_grid.tsx`).
  - **Groups.** A run is in every group it has alerts in (`getTrailRunGroups` in `@kbn/alertzero-common`, the one place
    that decides it, used by the server filter and the UI): **True positive** when it has true-positive alerts,
    **False positive** when it has false-positive alerts, **Other** when it has inconclusive or no-verdict alerts, when
    it has no readable classify output (failed, in progress, skipped, cancelled), or when all its counts are zero. So
    every run is in at least one panel, and a run with mixed verdicts is in each of its panels. A panel's title shows
    its number of runs (the `verdictTotals` of the list response).
  - **Grid.** Columns: Triage run (the start time to the second, the link that opens the trail), Detection rule,
    Alerts (the run's alerts in that panel's group: true positives, false positives, or inconclusive plus no-verdict
    for Other; a dash when the run's counts are unknown), Verdicts (a badge per non-zero count of all verdicts, a dash
    for none) and Status. A leading Actions column has icon buttons, each with an accessible name and a tooltip: open
    the trail (always), open the detection rule (when the run has a rule id) and open the run's workflow execution
    (when the user can read managed workflow executions), the last two in a new tab. The server sorts newest first, so
    column sorting is off. Each panel has its own loading, empty (a message per group), and error state (with a
    retry), its own pagination (10, 20 or 50 runs per page, 20 by default, kept in the panel, not the URL) and an
    `aria-label`.
  - **Lazy Other panel.** True positive and False positive load on mount. Other starts collapsed and makes no request
    until it is expanded; its title count still shows as soon as any panel has loaded, because the totals are read
    from the query cache (`use_trail_run_totals.ts`), keyed by range, not from the panel's own request.
  - **URL.** `range`, one page param per panel (`tpPage`, `fpPage`, `otherPage`; each defaults to 1 and is bounded
    like the old `page`), and `trail`, `alert`, `proposal`, `pin`, `only`, `view`. Changing the range resets the three
    pages. The old `page` param is ignored: an old shared URL still opens its trail. Whether the Other panel is
    expanded and the page size are local state. A page beyond the last page of a panel (a stale URL such as
    `tpPage=9`) moves to the last page, replacing the stale history entry so Back is not trapped; a group without
    runs shows its empty message.
  - **Scan cap.** Grouping by verdict needs each run's classify output, so the server reads the newest runs of the
    range up to `MAX_TRAIL_VERDICT_SCAN` (500) and groups, counts and pages those. When the range holds more runs
    the response is `truncated` and the page shows one note above the panels: the panels list the newest runs of the
    range.
- **Flyout tabs**: the flyout has two tabs over the one trail it loaded: **Summary** (the default) and **Full trail**
  (the graph below). The selected tab is the optional `view` URL parameter: `view=graph` selects Full trail, and any
  other value or none selects Summary, so existing links open on the Summary. The parameter is written only for the
  graph and only while a trail or an alert is open, so closing the flyout drops it; it stays while another trail is
  opened from the list. "View trail" in the queue and the list rows open on the Summary.
- **Summary**: built in the browser from the trail alone (`summary/trail_explanation.ts`: `buildTrailExplanation`), with no
  model call, no extra request and no change to the trail payload. It has one block per group of alerts, the group of
  the focus alert first. A block gives the verdict and the lowest confidence against the group's confidence floor, why
  (the top two contributing factors, and the rationale), what it means for the analyst (awaiting a decision with the
  proposal's expiry, past its expiry, closed, dismissed, rejected, expired, the action failed, below the floor so no
  proposal, not a false positive, triage failed, the proposed action is running, the proposal was replaced by a newer
  revision, a proposal tagged on the alerts with no record yet, or not yet known), and the proposal's category, the
  number of alerts it covers and its action (the known close-as-false-positive action by name, any other as "an
  action"); a proposal that has no record yet has none of these. A group says when its alerts have different
  confidences (the server groups by verdict, so verdicts never differ in a group). A run whose batch could not be read
  or was skipped says so at the top instead of listing groups, and a run in progress or failed has no groups. A collapsed
  Details section holds the floor, autonomy, run start and duration, earlier attempts, the group's alerts, the parts
  of the trail that could not be read (the block also says so, apart from a proposal its result line already names) and,
  apart, the parts that were never recorded (no Investigation tag, no proposal tag), which are not a failed read. A
  proposal is read only for a group the graph draws one for (a proposal candidate). Alerts that got no verdict form a group of their own, as in the graph. The
  Summary never says who decided: the outcome node does not record it. Its wording is in `summary/translations.ts`;
  a kind or verdict it does not know (a newer server) is shown as it is. Under "Why", each group has a collapsed
  **Evidence considered** block (`summary/evidence_facts.tsx`, shared with the graph panel): the rule, prevalence,
  noise, close history and entities, then per alert of the group its curated fields and related-alert count; the
  per-alert list is mounted only after the first open. Everything in it is plain text. When the evidence node is
  `unavailable` the block is one line with the reason (the same sentence as the graph card, with a warning icon
  except for a never-recorded run), and the group count never changes with the node. Next to the Investigation link,
  a group whose Investigation recorded something has a collapsed **What the investigation recorded** block
  (`summary/investigation_facts.tsx`, shared with the graph panel; mounted on the first open): the stored summary under
  its label with the update time, the affected entities, how many events were recorded (a count only, no list), the
  line with the reason when the details could not be read (neutral for `investigation_details_not_loaded`, with a
  warning icon for `investigation_details_unreadable`) and an "Open in chat" link. A group with no Investigation, or
  one that recorded nothing, has no block; when the only thing to say is the reason, that one line stands on its own,
  not collapsed. The explanation reads the fields from the node (`ExplanationGroup.investigation`: `summary`,
  `updatedAt`, `entityCount`, `eventCount`, `detailsUnavailableReason`).
- **Full trail**: the trail graph (`@kbn/alertzero-graph`). Group cards list their alerts and a
  below-floor group shows the compared confidence and floor. Nodes link to the batch run, Investigation and
  review run where the id is known and the user can open it. Execution links (batch and review) appear only when
  managed workflows are shown and the user can read workflow executions; the Investigation and Alerts links do not
  depend on that. The verdict and decision group cards also link to the Alerts page, with a "View in Alerts" link for
  the group and a link on each listed alert id. The detection rule title links to the Security rule details page
  (`/rules/id/<ruleId>`, built with the `rules` deep link of the Security app; the Alerts links use its `alerts` deep
  link) when the rule id is known. The review node links under the workflow id its run carries
  (`system-create-proposal`), and has no link when the run's document has none, rather than a wrong workflow page.
  The proposal creation node links to its run in the Workflows app under its own
  workflow (`/<workflowId>?tab=executions&executionId=<id>`), on the same condition as the other execution links.
  The other nodes, including the alerts node and connectors, have no link.
- **Evidence note and inline panel**: the `evidence` node is drawn as a **satellite above the triage run**: a compact
  note card (260 px wide) centered over the batch card, outside the layout of the spine (it adds no column and moves no
  card) and joined to the batch by a short straight dotted line with no arrow (the `context` edge, no connector pill).
  `toCanvas` marks it with `asideOf` (the source of its `context` edge); the graph package lays it out and draws the
  line (`ASIDE_GAP` above the anchor). An evidence node with no `context` edge is laid out like any card. The note
  is part of the start view (the view when no focus target other than the start of the trail exists), so it is not cut
  off above the batch; the other focus targets leave it out. The card has the chrome of the other cards (the
  card with `compact`): the header with the icon, the title "Evidence" and the rule name as the subtitle, then one
  headline line, the prevalence ("4 alerts, 1 source, 1 actor"), and no details grid. It has no status badge, except
  when the note is unavailable, which shows the badge and its reason and states no fact. A click anywhere on the card
  opens the **inline panel** over the top left of the canvas (a `Panel` of the canvas supplied by `TrailGraph`): a heading with the title, a 1 px border, a scrolling plain-text body (`EvidenceFacts` of the
  node) and an x button named "Close" at the top right, 400 px wide, with the shell of the entity graph's Display panel
  (single column). The card-level click ignores clicks on a link or button of the card, such as a title link or the
  details button (below), which keep their own behaviour. The x, Escape and a click on the
  canvas background close it (a drag of the canvas does not); the x and Escape return the focus to the card, and
  opening moves the focus into the panel. One panel is open at a time: opening another replaces it. An `unavailable`
  evidence node has no panel (its card already says why), and when the trail is loaded again and the open node is gone
  or unavailable, the panel closes and does not reopen by itself. The panel has a "Read in Summary" button when
  `TrailGraph` is given `onShowSummary`, which the flyout sets to switch to the Summary tab.
- **Investigation card and panel**: the card keeps its status and alerts cells and its title link to the chat, and adds
  one info line, "N entities, M events" (ICU plurals; a part is left out when it is zero or unknown, and there is no line
  when neither exists; `graph/trail_investigation_headline.ts`, which the layout reads too, so the card height follows
  through the note-line mechanism). A card whose record is unavailable has no line, and a `detailsUnavailableReason`
  adds no card text: the panel and the Summary say it. An Investigation that has something to read (the rule of
  `hasTrailPanel`: a summary, entities or events) has the details button and opens the same inline panel as the
  evidence note, titled "Investigation": the stored summary under its label with the update time, "Affected
  entities" (name, else id, with the type), an **Activity** accordion titled "Activity (N events)", collapsed and
  mounted on the first open, with per event its time, author, kind ("Message", "Agent round", "Attachment"), text, tools
  ("Tools: a, b") and attachment type, and a line "+N earlier" when `eventCount` exceeds the carried events; the reason
  line for details that could not be read; and the "Open in chat" link. A section with nothing to show is left out.
  One panel is open at a time across the evidence note and the Investigations; a trail loaded again that removes the
  open node, or leaves it without content, closes the panel, which does not reopen by itself.
- **Details button (the cue of a clickable card)**: a card that opens a panel shows an always-visible icon button
  (`inspect`, tooltip "Show details", accessible name "Show details of <title>") at the right of its header, after the
  status badge when there is one; the header keeps its height and the title and subtitle still truncate. It has
  `aria-haspopup="dialog"` and `aria-expanded` while its own panel is open, and it is the keyboard route to the panel
  (Tab to it, Enter or Space): the title is no longer a panel trigger (the Investigation title stays the link to its
  chat). Escape and the x of the panel return the focus to it. `hasTrailPanel` (`graph/trail_panel_context.ts`) is the
  one rule for which nodes have a panel (the evidence note, not unavailable; an Investigation, not unavailable, with a
  summary, entities or recorded events); it decides where the button is drawn and which panel the graph opens.
  Unavailable cards, cards of other node types and cards with nothing to show have no button and are not clickable.
- **Connectors**: a pill as in the entity graph: a 220x72 layout box holding a 26 px pill with a kind icon (`play`,
  `shield`, `folderOpen`, `checkCircleFill`, `bell` for execution, verdict, record, outcome, detection) and the label.
  A skipped connector has a dashed border; the pill still pulses a `pending` connector (static under reduced motion),
  which the server no longer emits. Edges have no label and an arrowhead only when they do not end at a connector.
- **Cards**: entity-card style, 300 px wide: a header with a tinted icon box, title, subtitle and status badge, then
  a details grid (two cells per row) and note lines. A group card with more than one alert has the ghost of a second
  card behind it. Icon and color follow the node type:

  | Node | Icon | Color |
  |------|------|-------|
  | `detection_rule` | `radar` | primary |
  | `alerts` | `bell` | danger |
  | `triage_batch` | `play` | primary |
  | `evidence` | `documents` | accentSecondary |
  | `classification` | `shield` | by verdict: true positive danger, false positive success, inconclusive warning, no verdict subdued |
  | `triage_decision` | `routeSplit` | accent |
  | `investigation` | `folderOpen` | primary |
  | `proposal` | `flag` | warning |
  | `proposal_creation` | `plusCircle` | accentSecondary (teal; no other node type has it) |
  | `review` | `check` | primary |
  | `outcome` | `checkCircleFill` | by outcome: closed as false positive success, rejected, action failed and triage failed danger, the rest subdued |
  | unknown type, verdict or outcome | `question` | subdued |

- **Proposal creation node**: titled "Proposal creation"; the subtitle is the workflow name ("Create AlertZero
  proposal", the raw workflow id as its tooltip; a workflow this UI does not know is shown by its id). The details
  grid shows Status, Started, Duration and Triggered by (a dash when unknown); a duration of an hour or more reads
  `18 h 45 min` because the run waits for the human review. It is 300 x 183 px like the triage run card and, being a
  source, the layout puts it in the column of the Investigation, just before the proposal. It is not an origin
  (the origin ring stays on the `alerts` node). It belongs to the pipeline of its proposal (investigation, creation,
  proposal, review), which is the initial view while that proposal is in progress.
- **Rule node**: the first card of a trail. Its title is the rule name ("Detection rule" when the name is unknown), the
  subtitle is "Detection rule", and the details grid shows "Rule ID" (the first 8 characters of a long id, the full
  id as the tooltip, a dash when unknown) and "Alerts" (the alert count). It has no origin ring: that stays on the
  `alerts` node it is connected to.
- **Alignment**: the layout snaps the center of each node to the 8 px grid (not its top-left corner), so the nodes
  of a straight chain, whatever their heights, share one center line and their edges are horizontal. Nodes of one
  rank share the same center x.
- **Focus targets and initial view**: the trail opens at no more than 60% zoom (`initialMaxZoom`), fitted to the
  first of its focus targets, so the first cards are legible. The targets, in order, are: (1) the initial target;
  (2) the opened alert's group, labeled "Opened alert's group" (its classification, decision and Investigation
  nodes), when it is not the initial target; (3) the other proposals in progress, in trail order (each one is its pipeline: the investigation that
  opened it, the creation run, the proposal and its review); (4) "Start of the trail" (the first six nodes: rule,
  alerts, batch, their connectors and the first verdict, plus the evidence note), always last. It is left out when
  another target holds exactly its nodes. The initial target is: with a focus alert whose group's proposal is in
  progress, that proposal's pipeline; with a focus alert otherwise, the group; with no focus alert (or no group
  that lists it), the pipeline of the first proposal in progress; and with none of these, the start view, with the
  evidence note. A proposal is "in progress" when its `proposal` node has `status: in_progress`, which the server
  sets for a proposal that is `pending` (waiting for a person) or `executing` (its action is running); the creation
  run does not count. Cycling: a flag button in the controls (tooltip: the next target, "label, N of M (Space)")
  and the Space key jump to the next target and wrap around; the button exists only with two or more targets. Space
  works only while the canvas itself has focus (click the canvas background first, or Tab to it): on a card or a
  button it keeps its own meaning (it opens the evidence panel from its details button, presses a button). A polite live region announces
  each jump ("Focused: label, N of M"). A trail whose only target is the start of the trail has neither the button
  nor the canvas tab stop. The cycle starts over when the targets change or the view is fitted to the initial
  target again. The zoom controls are unchanged: "Fit view" fits every node and "Center on highlighted nodes"
  centers on the Alerts node.
  The view is re-fitted to the initial target only when the set of nodes changes (for example a node is added while
  an in-progress trail is polled), never on a refresh that returns the same nodes, so panning and zooming survive the
  10-second polling.
- **Highlight**: as in the entity graph, only the origin is highlighted: the `alerts` node gets the origin ring (the
  card decides it from the origin ids the view model computes, the ids of the `alerts` nodes), "Center on highlighted
  nodes" centers on it and the minimap marks only it. The focus alert's path is not highlighted: cards keep a plain
  border and no edge is highlighted; the focus alert is only marked in the group cards and drives the initial view.
  Pinning an alert (next bullet) is what highlights a path.
- **Pin an alert**: one alert at a time can be pinned, from the pin button of any alert row (the group cards, the
  "Show all" popover and the Details list of the Summary; the button's name stays "Pin alert <id>" and `aria-pressed`
  tells whether it is the pinned one; only its tooltip flips to "Unpin this alert"). Pinning or unpinning from a
  button, or from the chip, moves the alert's row into another card (or back): the keyboard focus then follows to the
  alert's new pin button, and a pin that changes any other way (the URL, a poll) moves no focus. It is computed in the browser from the loaded trail (`graph/trail_pin.ts`); the payload and the
  routes do not change.
  - *The split*: the pinned alert is taken out of the `classification` and `triage_decision` cards that list it with
    other alerts: each becomes the pinned piece (id `<id>#pin`, only that alert, its own confidence range, marked
    with a pin in its header) and the rest (the original id, the other alerts, ranges recomputed), with their
    connectors drawn again between the pieces that share an alert. A card whose only alert is the pinned one is not
    split; a card without it is untouched. A pin that names no alert of the trail is ignored: no chip, nothing changes.
  - *The highlight*: the path of the pinned alert (the rule, the alerts, the batch, its pieces, the shared
    Investigation, its own proposal, creator run, review and outcome) is drawn with highlighted edges: the graph
    package's `highlightedEdgeIds` prop draws each edge of the path 3px thick in the primary color, with a matching
    arrowhead and above the other edges. The edge to the evidence note (kind `context`) is never one of them, and
    nothing is dimmed: every node and edge keeps its normal look. The same highlight is drawn with the switch on.
  - *The chip and the switch*: at the top right of the canvas a chip names the pinned alert (one ellipsised line,
    copy button, link to the alert, an unpin button) and holds the switch "Show only this alert's path", which hides
    the other chains of the trail.
  - *Focus*: the pinned alert replaces the server's focus alert for the derived trail, so the initial view and the
    focus cycle follow its group, and the Summary lists its group first (`buildTrailExplanation(trail, now, {
    pinnedAlertId })`). The Summary itself still reads the original trail, not the split one. A panel open on a
    card that the pin or the switch removes closes and does not reopen.
  - *URL*: `pin=<alertId>` (bounded like `alert`) pins an alert of an open trail, and overrides `alert`, which pins
    its own alert by default; `only=1` turns on the switch (it needs an effective pin). Both belong to an open trail,
    so a stale `pin` or `only` without `trail` or `alert` is dropped. A `pin` longer than 128 characters (the bound of
    `alert` and `trail`) is ignored as if it were absent, and the effective pin then falls back to `alert` (none
    without one). Unpinning a trail opened by `?alert=` goes to
    `?trail=<the run it resolved to>` (the same run, not another run of that alert), keeping `view`, `range` and `page`;
    on a `?trail=` trail it removes `pin` and `only`. Pinning from a row of an `?alert=` trail switches to
    `?trail=<run>&pin=<id>`. All of these push a history entry like the view tab, so Back and Forward step through
    them and a reload reproduces the view. `getPinUrlState` holds these transitions.
  - *Opened from a proposal*: `proposal=<proposalId>` (bounded like `alert`; it belongs to an open trail, so a stale
    one without `trail` or `alert` is dropped) says the trail was opened from a proposal, which the queue's
    "View trail" link writes (`?alert=<first alert>&proposal=<proposal>`). A proposal covers several alerts, so the
    trail pins **nothing**: `alert` stays in the URL only as the lookup key the server resolves the run by (a
    proposal records its alerts, not its triage run), and `getEffectivePin({ pin, alert, proposal })` ignores it
    while `proposal` is present; only an explicit `pin` pins. The server's focus alert (its first alert) is not a
    focus either: the derived trail the graph and the Summary use is stripped of it (`withoutFocusAlert`), so no
    alert row is bold or shaded and no focus-group logic follows it. The whole trail is drawn (no chip, no pin mark,
    no split, no path edges) and the view opens on the pipeline of that proposal (its Investigation, creation run,
    the proposal and its review, also when the proposal is no longer in progress: `getFocusTargets(trail, {
    proposalId })`, matched on the proposal's `rootProposalId`), and the Summary lists the proposal's group first
    (`buildTrailExplanation(trail, now, { proposalId })`). Pinning an alert from a row then goes to
    `trail=<run>&pin=<id>` (the user chose an alert: `alert` and `proposal` are dropped) and unpinning to
    `trail=<run>`. A trail opened by an alert (`?alert=` alone, the alert menu's "View trail", the home page's other
    alert links) keeps pinning that alert.
- **Rings**: the `alerts` node has an origin ring (primary); an `in_progress` or `pending_creation` card has a
  pulsing warning ring, the only in-progress cue since links are solid. The Expires cell shows a "Past expiry" hint
  for an overdue pending proposal.
- **Gate**: the page needs the proposals capability (as the queue does); without it, it shows a prompt naming it.
- **Freshness**: the list shows its loading state while it holds the previous range or page. The list (a run is
  executing) and an open trail (a node is `in_progress` or `pending_creation`) are read again every 10 seconds until
  they settle. The flyout words `not_found` and `forbidden` for the run when opened by `?trail=`, for the alert when
  opened by `?alert=`.
- **Queue link**: proposal cards in the queue have a "View trail" link, rendered through the `renderRowActions` slot
  of `@kbn/agentic-investigations-common`. A plain click opens the trail of the first alert in the proposal's action
  input in the same flyout (Summary first) on the page the user is on, without navigating. As on the Trails page the
  open trail is in the URL (`?alert=<alertId>&proposal=<proposalId>`, and `view=graph` for the graph, see "Opened from
  a proposal" above: the trail is opened from the proposal, so no alert is pinned; `useConversationsUrlParams` reads and
  writes them with `parseTrailUrlState`), so it survives a reload, can be shared and Back closes it; on the home page
  an alert or a run (`trail=`, which pinning another alert of an alert trail switches to) opens a trail, and `view`
  alone opens nothing. The link's `href` is the Trails page
  with that alert and proposal open, so a modified click (a new tab or window) lands there. The proposal id is the
  proposal's `rootProposalId` (its own id when it has none), which is what a trail matches a proposal on.
- **Direct URL**: `/app/alertzero/trails?alert=<alertId>` opens the flyout for that alert, fitted to its initial
  target (the pipeline of its group's proposal when that is in progress, else its group; see Focus targets) and with
  the alert marked in the group cards (`?trail=<batchExecutionId>` opens a batch without a focus alert: the first
  proposal in progress, else the start of the trail).
- **From other apps** (`openTrailFlyout`): the browser start contract has
  `openTrailFlyout({ alertId }) => { close }`, for plugins that show alerts (the Security alerts table and flyout)
  and want to open the trail of one in place. Any plugin that lists `alertzero` as an optional dependency may call
  it; the call does nothing while `xpack.alertzero.enabled` is off. The contract's `trailAvailable$` (an `Observable<boolean>`)
  lets a caller hide its entry point instead of showing a dead one: it is true only while the kill switch is on, the
  per-space AlertZero setting is on, the space is supported, the subscription allows AlertZero and the user's
  capabilities allow reading it (the conditions that show AlertZero in the navigation, since the trail routes answer
  404 or 403 otherwise), and false while those are still loading and always while the plugin is disabled. It opens the same trail flyout on top of the current
  app, without navigating, with the alert pinned and the Summary tab selected, and a second call closes the first.
  `close()` and the flyout's own close button remove it, and so does a change of the page behind it: the flyout
  closes when the application location (path or hash) changes (`core.application.currentLocation$`: a link, a deep
  link) and when the browser history moves (`popstate`: Back and Forward, which also covers a Back that only changes
  the query string, as `currentLocation$` does not report it; core has no other API for that). It does not close
  for a change that the app makes itself with `pushState` (opening a flyout on the page, say). The flyout code is not in the plugin's page-load bundle: it
  loads on the first call, and `close()` before it has loaded cancels the open. It keeps its view, pin and "only this
  path" in component state, never in the URL, and applies the URL's pin rules (`getPinUrlState`). An alert with no
  trail (not triaged, pending, failed, not found) opens the flyout with its usual explanation; a flyout that cannot be
  loaded shows an error toast. It reads with the user's own privileges, so a user without the proposals privilege sees
  the flyout's error state, as the Trails page's gate is not applied. The flyout has its own React root (core's
  flyout overlays wrap their content in an `EuiFlyout`, and this one renders its own) with `rendering.addContext`,
  the start services and a `QueryClient` of its own.
  Escape pressed inside it closes it alone: every open `EuiFlyout` closes on any Escape (a `keydown` listener on the
  window), so over another flyout, such as the alert flyout, one Escape would close both. The opener listens on
  `document.body` (the flyout is portaled there), after what is inside the flyout has had the key, and before the window,
  and leaves Escape pressed elsewhere, or already handled (`defaultPrevented`), alone.

### Known approximations

- The Summary has no "decided by": the recorded trail does not carry the decider, so an audit of who approved a
  proposal needs a later change to what the outcome node records. Its only model-written text is the Investigation's
  stored summary, shown as read and labelled as written by a model and updated as notes are added.
- The Investigation's entities and activity are read for the first 10 Investigations of a trail only, and need converse
  access: the others show the stored summary (if any) and the reason the details are absent.
- A re-triaged alert's older batch trail shows the newest tagged Investigation and proposal chain: only the latest
  chain of each alert is read. The alert route picks the latest batch, so it is right there; opening an older batch
  directly (`?trail=`) can mix the older verdict with the newer chain.
- The alert scan assumes the alert's `@timestamp` is not changed after triage: it starts the scan there, so a
  timestamp bumped later by re-detection or suppression can read as `not_found`.
- The summary tiles and the list count differently. Tiles count alerts by `@timestamp` and their current `az:` tags;
  the list is by batch start time, so totals differ. The "Failed" tile counts the triage-failed tag, while the list's
  Failed status is a batch execution status. `pendingProposals` counts all pending AlertZero proposals (the origin is
  shared by every AlertZero proposal, not only triage ones).
- The queue's "View trail" link shows on any proposal whose action input has alert ids; the flyout says so honestly
  ("not triaged", "no run found") when there is no trail.
- Only proposals with a review run that names the proposal creation workflow get a creator node. A proposal raised by
  the Rule Coverage worker (for example) has the same chain, but its alerts do not exist, so it has no alert trail
  and its creator run is never drawn by this page.
- `rejected` is part of the outcome union but no current proposal state maps to it. `awaiting_decision` is part of
  it too, but the builder never draws it (the outcome node appears only when the outcome is final).

## Managed workflows

Owner plugin id: `alertzero`. A Watch is a grouping-only catalog entry (`system-security-watch-*`). Durable settings live on tagged Worker workflow documents, not on a Watch object.

Managed Worker definitions:

- `system-security-floor-alert-triage`
- `system-security-floor-attack-discovery`
- `system-security-hunt-continuous-threat-hunt`
- `system-security-detection-rule-tuning`
- `system-security-detection-rule-coverage`
- `system-security-forensics-endpoint-analysis`

Those definitions live in `src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/`. Each Worker's settings contract is one `WorkerSettingsDeclaration` in `@kbn/alertzero-common` (`impl/workers/<worker>/settings.ts`, next to the shared contract in `impl/worker_settings/`); AlertZero's `server/managed_workflows/workers/` derives defaults, validation, patch application and API projection from it, registered from `server/managed_workflows/worker_registry.ts`. Watch GET/list returns catalog placeholders only.

Worker definitions are `dynamic` + `auto` + `restorable`. They are installed on enable or a settings save with `workflowIdSuffix: spaceId`, so every space owns an independent copy. Disable changes enablement in place. Each Worker is a `yamlTemplate` whose template values mirror the settings API (shared fields flat, Worker-specific fields under `extras`) and are re-used during definition upgrades. Persisted values are validated against the Worker's current declaration on every read and write. Stored documents are never rewritten without a user request; instead the read path and every Worker's `yamlTemplate` run stored values through the same `upgradeStoredWorkerSettings` (`managed/definitions/alertzero/worker_settings_defaults.ts`). A schedule or extras key the document does not have yet is filled from the current default, extras a Worker no longer declares are ignored, and a stored autonomy level the Worker no longer allows is lowered to the nearest allowed level below it (never raised). So the settings page and the running workflow agree; installed copies pick up a change when `ready()` re-renders them and their rendered YAML or definition version moved. Any other value that is already stored is left as-is, including when it is out of range. Renames and other breaking shape changes have no compatibility path (see [Pre-customer state](#pre-customer-state)).

The prototype rule workflows remain static global installs and are not advertised to workflow selector UIs:

- `system-security-rule-tuning-worker` — the tuning sweep; the Rule Tuning Worker dispatches it (`workflow.executeAsync`) on its schedule setting (default 2h) per enabled space, and it remains directly callable for manual runs
- `system-security-rule-tuning-review` — launched per noisy rule by the tuning sweep, each run holding its own approval gate
- `system-security-coverage-worker` — the coverage sweep. The Rule Coverage Worker dispatches it (`workflow.execute`) on its schedule setting (default 1h) per enabled space with its lookback and max gaps settings
- `system-security-coverage-review` — launched per pending coverage gap by the coverage sweep, each run holding its own approval gate
- `system-security-rule-creation` — launched by a coverage review when nothing covers the gap
- `system-security-rule-preview` — called by both of the above

### Managed definition `version` vs product “v1”

Two different version fields:

| Field | Where | Meaning |
|-------|--------|---------|
| YAML `version: "1"` | Top of each Worker `*.yaml` | Workflow document schema / format version (stays `"1"` until the YAML language changes). |
| Definition `version: N` | The Worker's module under `managed/definitions/alertzero/` | **Managed reconciliation counter** for `@kbn/workflows/managed`. Bump only when a change outside the rendered YAML, such as `billable` or `management`, must reach installed copies (`versionStrategy: 'auto'`). |

Start a new definition at `1`. This counter is not product SemVer; once a definition has been published, do not reset it without an explicit managed-document migration decision. Changes to a Worker's YAML, its defaults in `worker_settings_defaults.ts`, or a render helper in `src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/worker_template_values.ts` need no bump: the platform hashes the YAML each copy renders, and the startup pass reinstalls the copies that differ. To see whether an enabled Worker's copy in a space is behind, read its `workflowOutdated` field rather than comparing `managedVersion` across spaces.

### Central AlertZero Worker registry guide

The current YAML files are Worker stubs rather than final Watch-team definitions.

1. Define the stable Worker id, display name, and Watch membership in `@kbn/alertzero-common` (`SYSTEM_SECURITY_WORKER_CATALOG`). Per-space document ids are produced later by `workflowIdSuffix: spaceId`.
2. Add a per-Worker managed definition module under `kbn-workflows/managed/definitions/alertzero` and include it in the platform `managedWorkflowDefinitions` registry. Keep `pluginId: 'alertzero'` and `ALERTZERO_WORKER_MANAGEMENT` (`dynamic` / `auto` / `restorable`).
3. Add the Worker's allowed autonomy levels and defaults (`allowedAutonomyLevels`, optional `scheduleInterval.defaultValue`, optional `extras.defaultValue`) to `managed/definitions/alertzero/worker_settings_defaults.ts`, and run its `yamlTemplate` values through `upgradeStoredWorkerSettings` with them. Then add its `WorkerSettingsDeclaration` in `@kbn/alertzero-common` (`impl/workers/<worker>/settings.ts`), built from those defaults plus the `extras` schema, and list it in `WORKER_SETTINGS_DECLARATIONS`. On the server add the Worker to `WORKER_SETTINGS_VERSIONS` (and the `RegisteredWorkerId` union) in `server/managed_workflows/workers/worker_settings.ts`; `workers/index.ts` then registers it from the catalog through the shared registration, which reads the declaration. Add a stored-shape fixture at `server/managed_workflows/workers/fixtures/<worker_id_in_snake_case>/current.json`, and regenerate the settings contract snapshot ([Changing Worker settings safely](#changing-worker-settings-safely)).
4. Enablement is lifecycle state: templates start with `enabled: false`, and AlertZero enables the installed per-space document through the request-authorized Workflows update API. After any settings install, AlertZero also calls that CRUD path so Task Manager resyncs.
5. Defaults from the declaration are used for a fresh per-space install. Persisted values are untrusted: on read and write they are parsed by the Worker's complete schema (`workerId` literal, `autonomy` restricted to the allowed levels, `scheduleInterval` only if declared, `extras` only if declared, unknown keys rejected). A stored document that fails projects the Worker as `unavailable`.
6. A PATCH composes the next settings from the stored ones and validates the result with the same complete schema (semantics under [Worker-specific settings](#worker-specific-settings-extras)). Failures return 400 naming the field; nothing is written. Do not add per-Worker branches to the server path — extend the declaration.
7. `toSettings` projects stored values into `WorkerSettings`: `workerId`, `autonomy`, `scheduleInterval` for schedule-driven Workers, `extras` for Workers that declare them. Read and PATCH use the same names and nesting.
8. Add settings-module tests for defaults, patches, and that projected keys are not stripped. Add managed-definition tests for valid rendered YAML and registry tests for catalog/settings wiring.
9. If the Worker loses some or all of its work while another Worker is off (it acts on records that Worker writes, or hands records to it that only it reads), add an entry to `WORKER_DEPENDENCIES` in `public/pages/watches/worker_dependencies/worker_dependencies.tsx`. The entry carries its own dialog and warning copy, which names only what is lost.
10. Every child workflow the Worker calls with `workflow.execute` or `workflow.executeAsync`, directly or through another child, sets `run-as-mode: inherit` with a literal `workflow-id` (see [Worker lifecycle](#worker-lifecycle)). Action workflows keep the default identity.
11. An AI index the Worker writes gets its id and destination in `common/ai_indices.ts` and one entry in `ALERTZERO_AI_INDICES` in `server/context_engine/ai_index_registry.ts`. Set `spaceScopedTemplate` when Context Engine has to scope its documents by space: AlertZero then installs a template that maps `permissions.kibana.privileges` as `nested` and records a write gate that stays closed until it is installed. The plugin does not enforce the gate: the index's writer checks `isAiIndexWritable(id)` on the start contract before each write, or it can auto-create the index from the base template before the nested one exists. Index ids and template names are permanent.
12. Steps and feature flags the Worker owns go in its `WorkerServerDefinition`, kept with the Worker's code and listed once in `WORKER_SERVER_DEFINITIONS` (`server/workers/index.ts`). The plugin's other `workers` folders hold the Workers API service (`server/services/workers/`), its routes (`server/routes/workers/`) and Worker settings (`server/managed_workflows/workers/`). Steps read platform services through `WorkerServerContext`; a service it does not offer yet is added there. A step reads a flag with `context.getFeatureFlag(FLAG)`, where `FLAG` is a boolean or string `WorkerFeatureFlag` listed in the Worker's `featureFlags`; its `fallback` applies before the first value arrives and wherever no flag provider exists. Reading a flag no Worker lists throws at run time.
13. Each Worker event the `alertzero.reportWorkerOutcome` step reports is declared in the Worker's own telemetry files (see [Adding an event](server/telemetry/README.md#adding-an-event)).

The Workers service owns per-space installation, reading persisted values, enable/disable, and upgrades. Settings responses carry a logical revision (`settingsRevision`, `null` before the per-space document exists). A settings PATCH sends the revision its draft was built from; the server returns 409 when the stored revision differs and the client keeps the draft. Compare-then-write, not an atomic guard.

`workflowOutdated` (see `Worker` in `@kbn/alertzero-common/impl/schemas/components/watch_settings.schema.yaml`) covers only the Worker's own per-space workflow. The shared child workflows it calls are installed once in the global space at each start, and a failed install there shows only in the startup log. Each Kibana start reinstalls the outdated copies its startup pass reaches, so a copy still outdated after a restart was not upgraded. Look for `Failed to install managed AlertZero workflow` and `AlertZero managed workflow reconciliation failed` in that start's log. A copy whose template throws for its stored settings stays outdated until those settings change.

### Scheduled Workers

Not every Worker is schedule-driven — some are event-triggered — so a schedule is a per-Worker opt-in rather than part of `CommonWorkerTemplateValues`. A Worker without one carries no interval in its template values and none in its projected settings.

Scheduled Workers today: `system-security-floor-alert-triage` (default `15m`), `system-security-floor-attack-discovery` (default `24h`), `system-security-detection-rule-tuning` (default `2h`) and `system-security-detection-rule-coverage` (default `1h`). The Alert Triage and the two Detection Workers also keep a `manual` trigger for on-demand sweeps.

The interval is a positive count with a unit of minutes, hours or days (`'30m'`, `'24h'`, `'7d'`). It is validated by the `WorkerScheduleInterval` OpenAPI schema at the route boundary and rendered verbatim into the trigger's `every`. Seconds are not offered: the workflow engine only accepts `s` at 60 or above. Changing an interval rewrites the workflow YAML, and the post-install `updateWorkflow` call is what re-registers the Task Manager task.

To give another Worker a schedule:

1. **`<worker>.yaml`** — add a `scheduled` trigger. Keep `manual` alongside it if the Worker should also support on-demand runs; the scheduler reads only scheduled triggers.

   ```yaml
   triggers:
     - type: scheduled
       with:
         every: "__WORKER_SCHEDULE_INTERVAL__"
     - type: manual
   consts:
     worker_settings:
       scheduleInterval: "__WORKER_SCHEDULE_INTERVAL__"
   ```

2. **`<worker>.ts`** — swap the template type and renderer:

   ```ts
   import { renderScheduledWorkerYaml, type ScheduledWorkerTemplateValues } from './worker_template_values';

   yamlTemplate: (values: ScheduledWorkerTemplateValues): string =>
     renderScheduledWorkerYaml(WORKER_YAML, values),
   } as const satisfies ManagedWorkflowDefinition<ScheduledWorkerTemplateValues>;
   ```

3. **`worker_settings_defaults.ts`** — add `scheduleInterval: { defaultValue: '<interval>' }` to the Worker's defaults, and pass it through in its declaration in `@kbn/alertzero-common` (`impl/workers/<worker>/settings.ts`). Presence is the opt-in: it drives fresh-install defaults, the interval rendered for documents that predate it, the projected settings, and whether an interval PATCH is accepted or rejected with a 400 naming `scheduleInterval`.

Nothing changes in the API schema or the UI: `scheduleInterval` is already optional on `WorkerSettings` and `WorkerSettingsWrite`, and the interval control renders purely off the field's presence in the read body. A new schedule on an existing Worker takes effect on the next save or enable.

Tests to update:

- `managed_workflow_definitions.test.ts` — add `scheduleInterval` to the Worker's `templateRepresentativeValuesById` entry.
- `worker_registry.test.ts` — set the Worker's `EXPECTED_WORKER_SETTINGS` entry with its `scheduleInterval` and add `'scheduled'` to `triggerTypes` (keep `'manual'` if the YAML keeps that trigger).
- `worker_settings.test.ts` — add the Worker to `SCHEDULED_WORKER_IDS` so the "rejects an interval patch" cases stop running against it.
- `worker_settings_compat.test.ts` — regenerate the settings contract snapshot (see [Changing Worker settings safely](#changing-worker-settings-safely)).

### Alert Triage sweep

Alert Triage no longer runs once per rule execution, and enabling it attaches nothing to rules. It is a scheduled sweep that plans budgeted, fair batches of waiting alerts and starts one batch workflow per rule, so triage stays a bounded share of Task Manager.

- **Sweep** (`system-security-floor-alert-triage`, per space, concurrency `drop`, max 1): checks Task Manager headroom, reclaims claims whose batch is gone, picks a batch per rule within the budget, claims the alerts with `az:triage_pending`, starts the batches with `workflow.executeAsync`, and records each execution id on that batch's alerts as `az:triage_exec:<id>`. If that tag cannot be stored after retries, the sweep cancels the batch it just started, so the next sweep does not plan the same alerts again while it runs. Every sweep writes `skip_reason` (`none`, `tm_behind`, `tm_unknown`, `live_batches_unreadable`, `in_flight_ceiling`, `nothing_pending`) and its planning numbers to its own execution output, including `aged_out_alerts`, the count of open alerts older than the look-back that were never triaged (`-1` if that count failed).
- **Batch** (`system-security-floor-alert-triage-batch`, installed once, concurrency `queue`): 4 batches analyse at once per space and the rest wait without holding a Task Manager slot, up to 40 in flight. Each batch opens one Investigation, calls the Alert Triage classification workflow, writes verdict tags and notes, removes the claim, and hands confident false positives to the closure review as one proposal. `server/alert_triage/batch_concurrency.test.ts` pins the YAML numbers to the planner constants.
- **Settings:** `scheduleInterval` (default `15m`), `extras.budgetPerHour` (default `1300`), `extras.lookbackHours` (default `24`), `extras.minSeverity` (default `low`, which triages every alert; a higher value keeps lower-severity alerts from ever reaching the Worker), `extras.excludeBuildingBlocks` (default `false`; an EQL sequence's own alert is not a building block, so sequences stay covered) and `extras.excludedRuleTags` (default empty, at most 50 tags; a rule carrying any listed tag is skipped, matched exactly including case), plus the existing confidence floor and autonomy. The look-back is the search window: older alerts are never read or tagged.

**What a cost unit means.** A batch costs 5 units of fixed overhead (the Investigation, the classification hop and the review hand-off) plus 1 unit per alert. The hourly budget is scaled to the sweep interval (`floor(budgetPerHour × minutes / 60)`), so changing the interval does not change the hourly total. Units are a planning currency, not tokens or seconds. Each rule gets up to 30 alerts first, then rules are topped up round-robin to 100 until the budget runs out.

**The classification workflow.** The batch calls `system-security-floor-alert-analysis`, a Worker-only copy of the standalone Alert Analysis workflow that AlertZero owns and installs with the rest of the Alert Triage workflows (it is not installed when `xpack.alertzero.enabled` is `false`). It reads no Security Solution setting, so turning the standalone Alert Analysis feature off does not stop triage. The batch passes the alerts it loaded, `autoCloseEnabled: false` (closing is a proposal, never inline), `autoCloseConfidenceScoreMinThreshold` from this Worker's setting, and the `alertzero_efficient` model feature (an operator's model on `alertzero_template_models` still wins). It passes no Investigation conversation id: the batch has no Investigation while it classifies, so the workflow posts no progress comments. The sweep skips alerts the standalone feature already analysed. It reads that feature's tag prefix for the space through `read_analysis_tag_prefix`, falls back to `alert-analysis` when it cannot, and never stops because of it. This bridge goes away with the standalone feature. The Worker path writes no tags with that prefix itself and records its results with the `az:*` tags.

### Attack Discovery Worker

The per-space `system-security-floor-attack-discovery` Worker runs `system-security-attack-discovery-worker`, which generates attacks through `system-security-attack-discovery-batched-generation` and starts one `system-security-attack-discovery-review` per attack. Generation looks back over the Worker's schedule interval, plus one minute so a tick covers the seam with the previous one. Generation runs the `security.attack-discovery.run` step with `ground_truth_gate_enabled: false`, so it does no false-positive triage of its own. The review's FP/TP analysis (`system-security-attack-discovery-fp-tp-analysis`) is the only place an attack is judged a false positive, and the review applies that verdict.

A false-positive verdict tags the detection alerts `az:ad_fp_chain` and acknowledges the ones still open, and does not close them. A true-positive or inconclusive verdict waits for the analyst gate. Approval tags `az:ad_correlated` and acknowledges the alerts still open, and the Investigation stays open. A dismissal acknowledges them too: a false-positive dismissal tags both `az:ad_fp_chain` and `az:ad_correlated`, and any other dismissal tags `az:ad_correlated`. The Investigation closes on a model false positive and on any dismissal. An expired proposal, a failed analysis, or a failed gate leaves the Investigation open and the alerts untagged. The gate writes `GATE FAILED`, and a later match treats that the same as a failed analysis. A later attack does not attach to a closed Investigation, an expired proposal, or a failed analysis. When several fingerprints match, one you can still join is preferred over a closed, expired, or failed one. The alerts a decision tags are the fingerprint's alert ids, capped at 100, plus that review's alerts and its same-run siblings. It starts its own review, with a note naming the Investigation it did not join. A continuation of an open review attaches. The attach re-reads the Investigation before it writes. Those alerts stay untagged until the gate, unless the re-read says the handoff was already approved, in which case the attach acknowledges them and tags `az:ad_correlated`. If the re-read says the Investigation has since closed, expired, or failed, the attach does not write on it. That attack is reviewed on its own, and that review gets its own fingerprint. While the Investigation is not readable yet, the continuation's alert ids stay off the fingerprint. If it is still missing after 15 minutes, that fingerprint is retargeted at the continuation only while it still points at the earlier attack, and the attack is reviewed on its own. The alert ids, the expiry, and the last alert become the continuation's. Hosts, users, and tactics stay. A second waiter starts its own review. The matcher does the same retarget when it finds a fingerprint whose Investigation is already older than 15 minutes. A second fingerprint is not created for the attack that claimed the document. The review's fingerprint reads are limited to the executing space. Generation skips `az:ad_correlated` and `az:ad_fp_chain`. Alert Triage does not: an alert in one of these attacks can still be malicious on its own, and an acknowledged alert stays eligible for triage.

### Worker-specific settings (`extras`)

`enabled` sits beside `settings`; `autonomy` and `scheduleInterval` are the shared fields inside it. Anything else lives under `settings.extras`, owned by the Worker's Watch team and closed per Worker. A PATCH is the editable subset of the read body plus the revision GET returned:

```json
{ "enabled": true, "settingsRevision": 3, "settings": { "autonomy": "manual", "scheduleInterval": "2h", "extras": { "analysisWindowDays": 7, "fpCountThreshold": 10, "fpRateThresholdPct": 50 } } }
```

Shared fields are per-field: omitted keeps the stored value, supplied replaces it. `extras` is whole-object: omitted keeps the stored object; supplied must be the complete valid object for that Worker and replaces it. No deep merge, no special `null`. Unknown keys, another Worker's fields, a replacement missing a required field, or an autonomy level the Worker does not allow are rejected with a 400 naming the field.

Adding a field to an existing Worker puts its schema, declaration, tests, template and control in the Worker's own files (Rule Tuning's analysis window is the worked example). The settings contract snapshot and the package exports (the `impl/schemas` and `impl/worker_settings` barrels and the package `index.ts`) stay common, so those still ask for common-layer review:

1. **Schema** — add the field to the Worker's extras object in `@kbn/alertzero-common/impl/workers/<worker>/settings.schema.yaml` (`additionalProperties: false`, required), run `pnpm openapi:generate` in that package, and cover its bounds in `impl/workers/<worker>/settings.test.ts`.
2. **Default** — add its default to the Worker's `extras.defaultValue` in `managed/definitions/alertzero/worker_settings_defaults.ts`; the declaration in `impl/workers/<worker>/settings.ts` picks it up. An installed document that lacks the key reads and renders that default; a stored value always wins.
3. **Template** — forward `values.extras.<field>` in the Worker's `yamlTemplate` renderer and YAML; the setting is done only when the saved value reaches the run. Then regenerate the settings contract snapshot ([Changing Worker settings safely](#changing-worker-settings-safely)).
4. **Control** — build a real control in the Worker's own folder under `public/pages/watches/custom_settings/<worker>/` (Rule Tuning lives in `custom_settings/rule_tuning/`), registered by Worker id in `custom_settings/registry.ts`. It receives `settings` and `onExtrasChange(extras)` and hands back the complete `extras` object. It never calls an API and there is no form generator or app-load completeness check; cover it with a component test.

The shared Watch page renders the interval control from the presence of `scheduleInterval`, offers only the Worker's `allowedAutonomyLevels` (one level renders as a fixed value), and mounts the registered custom component. Every card also carries a Models row linking to Stack Management → Feature Settings, where models are picked per space for each AlertZero tier; a Worker has no model setting of its own, so don't add one to `extras`. Every edit, including Enabled, changes a draft. Save validates all dirty Workers, then writes Worker by Worker with the revision each draft started from; failed Workers keep draft and error; Discard drops unsaved edits without undoing successful writes.

Worker dependencies (`WORKER_DEPENDENCIES`) are judged client-side against every Worker's saved enabled state, with this page's draft on top, so they work across Watches. Turning off a Worker that an enabled Worker depends on asks for confirmation before the draft changes; turning a Worker on never asks. Each Worker header carries one warning icon listing its reasons. After Save, an acknowledge-only notice lists why a saved Worker that is on cannot do all of its work: a missing model after every save, a disabled provider only after the save that turned the Worker on. The notice never blocks the save.

### Changing Worker settings safely

Every configured space stores its own copy of a Worker's settings, and that copy must keep reading after your change. `worker_settings_compat.test.ts` enforces this; you do not need to remember any of it.

- **Settings contract.** `server/managed_workflows/workers/test_helpers/settings_contract.snapshot.json` records each Worker's own settings schema and defaults, plus the two shared schemas every document and save goes through: `WorkerSettings` (the second stage of every Worker's complete schema) and `WorkerSettingsWrite` (the `settings` body of a save). When they change, the test says whether the change is safe for stored documents and for saves that used to pass. A normal test run never writes the snapshot; update it with:

  ```bash
  UPDATE_WORKER_SETTINGS_CONTRACT=true node scripts/jest x-pack/solutions/security/plugins/alertzero/server/managed_workflows/workers/worker_settings_compat.test.ts
  ```

  For a breaking change, update mode refuses to write until you also set `ACCEPT_WORKER_SETTINGS_BREAKING_CHANGE=<issue-url>`, naming the issue where the reset of the affected environments was agreed with the Common Worker Layer team. The URL and the breaking changes, computed against the base branch, are written into the snapshot. A PR stays red until every change that breaks the base branch's contract is listed in an entry it added; an empty or partial entry does not count. Update mode refuses to run in CI. The acceptance exists only while AlertZero has no customers; [security-team#19312](https://github.com/elastic/security-team/issues/19312) replaces it with a migration check.
- **Stored fixtures.** `fixtures/<worker_id_in_snake_case>/*.json` are documents configured Workers store; `current.json` is the shape a space stores today. Every fixture must read, render without throwing, and read back unchanged. From each Worker's `current.json`, a document missing a defaulted key must read and render exactly like one that stores the default, and a no-longer-allowed autonomy level exactly like the level it is lowered to; rendering never modifies the stored values. These checks compare renders with each other; what the rendered workflow contains is the Watch team's, tested by the managed definition and registry tests. A new Worker needs `current.json`.
- **Unclassified schema features.** A failure saying "Unclassified … Teach the Worker settings contract check about it" means the schema uses a JSON Schema construct the classifier does not know. Ask the Common Worker Layer team to extend `test_helpers/settings_contract.ts`; do not work around it.
- **Validation the contract cannot compare.** A failure saying "Cannot establish settings compatibility at …" means a stored or saved setting goes through a refinement (`.refine`, `.superRefine`, `.check`), a transform, a preprocess or a pipe. JSON Schema drops those, so a change to them would pass unnoticed. It is not a breaking change and cannot be accepted: express the constraint as a bound, an enum or a pattern, or ask the Common Worker Layer team to teach the contract to compare it.

A YAML-only edit touches nothing in the settings contract.

| Change | Result | What to do |
|---|---|---|
| New setting with a default, loosened bound, added allowed value, new Worker | Safe | Run the update command. |
| New schedule on an existing Worker | Safe | As above. Task Manager picks up the schedule on the next save or enable in each space. |
| Changed default | Safe | Run the update command. It reaches fresh installs and every stored document that does not hold the field; a stored value always wins. |
| YAML edit | Not a settings change | Nothing; installed copies re-render on their own. |
| Render-helper edit (`src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/worker_template_values.ts`) | Not a settings change | Nothing; installed copies re-render on their own. |
| Removed autonomy level that has a lower allowed level (for example `supervised` when `assisted` stays) | Safe | Run the update command. Stored documents holding the removed level read and render as the nearest allowed level; a trigger that depends on the level changes on the next save or enable in each space. |
| Removed `extras` from a Worker | Safe | Run the update command. Stored extras are ignored on read and render. |
| Renamed, removed or retyped setting; tightened bound; removed allowed value (autonomy: the lowest allowed level); new setting without a default, including a required key inside a nested object; removed Worker; settings version bump; a `WorkerSettings` or `WorkerSettingsWrite` change that rejects documents or saves that used to pass | Breaking | Prefer keeping the stored key and changing only the label. Otherwise, before customers, a coordinated reset recorded with `ACCEPT_WORKER_SETTINGS_BREAKING_CHANGE=<issue-url>` in update mode; after that, a migration ([security-team#19312](https://github.com/elastic/security-team/issues/19312)). |

`Safe` means safe on upgrade. While a rollout or rollback mixes versions, a Kibana that predates an added field shows that Worker as unavailable and rejects settings saves until every node runs the same version.

The contract compares what JSON Schema can express, on both stages of each Worker's complete schema and on the save body; validation it cannot express fails the build instead of being skipped. It does not cover the rest of the save request (`enabled`, `settingsRevision`) or the rules the Workers service adds on save, such as requiring a service account to enable a Worker.

Possible future improvements: if real incidents show that a setting stopped reaching the workflow input it is meant for, the owning Watch team can add a targeted test proving that particular setting reaches that input. Generic rules about rendered workflow content (no `undefined`, required YAML fragments, every stored setting changing the YAML) stay out of this gate. They block valid Watch-owned changes such as prompt edits, moving a value within the YAML, or retiring a setting from execution while keeping it readable, and resolving those false alarms would mean editing a CWL-owned test. Such rules should become mandatory only with an agreed ownership boundary and an exception process.

### Pre-customer state

AlertZero is not live. A new required extra or schedule key that has a default is read and rendered from that default when a document lacks it. Renames, type changes, and other breaking shape changes still have no compatibility path. A deliberate breaking change needs a migration under [security-team#19312](https://github.com/elastic/security-team/issues/19312) or a reset decision. When documents from earlier development builds do not validate, the fix is a clean reset of the affected per-space Worker documents, agreed with the Common Worker Layer team on an issue and recorded with `ACCEPT_WORKER_SETTINGS_BREAKING_CHANGE=<issue-url>` in update mode (see [Changing Worker settings safely](#changing-worker-settings-safely)).

## Working-group contribution map

| Area | Where to land |
|------|----------------|
| Shared types and OpenAPI | `@kbn/alertzero-common` |
| Managed Worker YAML, renderers, and template value types | `kbn-workflows/managed/definitions/alertzero` |
| Worker settings defaults, validation, patches, and API projection | `plugins/alertzero/server/managed_workflows/workers` |
| Worker steps and feature flags | The Worker's `WorkerServerDefinition`, listed in `plugins/alertzero/server/workers/index.ts` |
| Worker telemetry events | `plugins/alertzero/common/workers/<worker>/telemetry.ts` and `plugins/alertzero/server/workers/<worker>/telemetry.*`, with the contract test in `server/workers/<worker>/shipped_yaml_contract.*` |
| AI indices a Worker writes | ids in `plugins/alertzero/common/ai_indices.ts`, entries in `plugins/alertzero/server/context_engine/ai_index_registry.ts` (`ALERTZERO_AI_INDICES`) |
| Investigation / Proposal conversation projection | Agent Builder / Conversations (optional dep) |
| Live Watch projection | Workflows Management via `workflowsExtensions` |
| Skills projection | `server/services/utils/skills_projection_service.ts` + `server/services/watches/project_watch.ts` |
| Brief / in-app pages | `plugins/alertzero/public` |
| Solution nav nodes | `security_solution_ess` / `security_solution_serverless` navigation trees |

## In scope (PR1)

- Platform chrome (header + Security footer utilities)
- Throughline body order in Security nav; Discover → real Discover; Dashboards → real Security dashboards
- Brief queue, Watches catalog/detail
- Investigation details and chat hosted by Agent Builder

## Non-goals (this PR)

- Nesting routes under `/app/security` or importing Security page wrappers
- Pixel-perfect Throughline CSS port
- Implementing Workflows / Activity / Performance / Guardrails data
- No `.kibana-threat-intel-hunt-findings` index / hunt findings queue
- No AlertZero create or delete surface for custom watches

## Development

```bash
source ~/.nvm/nvm.sh && nvm use
node scripts/regenerate_moon_projects.js --update --filter @kbn/alertzero-plugin
node scripts/type_check --project x-pack/solutions/security/plugins/alertzero/tsconfig.json
node scripts/jest x-pack/solutions/security/plugins/alertzero/public/components/app_chrome/alertzero_chrome.test.tsx
node scripts/jest x-pack/solutions/security/packages/kbn-alertzero-common
```

### Page-load budget

Keep `pageLoadAssetSize.alertzero` lean — prefer a thin plugin entry over raising the optimizer limit. Keep the app UI behind `import('./application')` in `public/plugin.ts`. The shared package (`@kbn/alertzero-common`) must use an **explicit export allow-list** in `index.ts` — never `export *` for schemas. Star re-exports defeat optimizer tree-shaking and can pull Zod into the page-load bundle even when the plugin only imports a few constants.

Measure with:

```bash
node scripts/build_kibana_platform_plugins.js --dist --no-cache
# inspect target/public/bundles/metrics.json → "page load bundle size" for alertzero
```


## Discovering actions and revising proposals with Elastic AI

AlertZero registers the `alertzero-action-discovery` skill and
`security.alertzero.actions.list` tool. The skill exposes the action catalog tool
when loaded, with availability checked against the caller's AlertZero read
privilege and the current space's enablement setting. The tool repeats that check
when invoked.

Proposal revisions are owned by the shared proposals plugin. Its
`proposal-management` skill exposes `platform.proposals.revise` independently of
AlertZero. See the [proposal revision guidance](../../../../platform/plugins/shared/proposals/README.md#revising-proposals-with-elastic-ai)
for behavior and manual validation.
