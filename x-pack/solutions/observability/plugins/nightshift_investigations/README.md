# Nightshift Investigations Plugin

This plugin provides the domain API for starting and reading investigations, independent of which entity (significant event, alert, etc.) triggers them.

## Local development

To run investigations on a local Kibana against the ORCA-bench telemetry cluster, with the shared
eval sandbox, start Elasticsearch with EIS (`pnpm es snapshot --eis`) and Kibana (`pnpm start`),
then run:

```bash
node x-pack/solutions/observability/plugins/nightshift_investigations/scripts/setup_local_dev.js
```

It needs only dev Vault access. It writes a managed block to `config/kibana.dev.yml`, binds the
default space to the Nightshift service accounts, saves the ORCA connector on the investigator, and
gives the space the ORCA evals' source code context with the `github.com` egress it needs.
It also runs the Relay dev container (needs Docker; `--skip-relay` opts out) and points Kibana at it, then connects the stub's Slack workspace and binds `#general`.
`--remove` undoes it. See the
[`nightshift-local-dev` skill](.agents/skills/nightshift-local-dev/SKILL.md) for
what it changes, running ORCA questions, troubleshooting and rotating the shared credential.

## Automation instructions

After choosing a trigger, its panel shows an instructions field limited to 5,000 characters.
Alert and Slack triggers accept optional **Additional Instructions**. Scheduled triggers require
**Instructions**, which define the task for each tick. Clearing optional instructions restores the
default investigation behavior. The form and automation API enforce the same limit.

Instructions are operator guidance for the current round, below agent and system rules. Alert
snapshots and, in the new Slack workflow format, the triggering Slack message are untrusted
evidence. Each automation that joins an open investigation supplies its own round's guidance;
previous instructions remain in conversation history rather than being concatenated into a new
configuration. The saved conversation input includes the effective instructions, so later edits
to the automation do not change the record of earlier rounds.

Automation configuration still stores `execution.promptTemplate`. New workflows send alert and
Slack guidance separately as `instructions` to `nightshift.triggerInvestigation`; schedules keep
using `message` as the task. Existing alert workflows that send guidance as `message` are supported.
Legacy combined Slack messages retain their existing interpretation. New formatting takes effect
on create or the next save; no bulk workflow regeneration or historical rewrite is performed.
The stored `reasoningMode` remains compatible but is not exposed as an Investigate / Ask control.

## Alert trigger filters

Alert trigger rows can narrow which alerts start an investigation, besides rule names, tags,
severities and alert sources:

- `ruleTypeIds`: rule type ids, for example `slo.rules.burnRate`. Part of the workflow trigger
  condition (`event.rule.ruleTypeId`).
- `actionGroups`: action group ids the alert must be in when it becomes active, for example
  `slo.burnRate.alert` for a critical SLO burn rate alert. Part of the trigger condition
  (`event.alert.actionGroup`). Recoveries always pass, so they still reach the open investigation.
- `messageFilter` with `messageFilterMatchMode` (`substring`, the default, or `regex`): matched
  against the alert reason (`kibana.alert.reason`), case sensitive. The alert event has no reason,
  so the trigger step reads the alert and checks it, as it does for a Slack regex filter. Regex
  filters use RE2, so they have no lookarounds, and are capped at 1,000 compiled instructions. A
  miss is a skipped run with `skip_reason: message_filter`.

  The step reads the alert as the automations service account, so a reason filter only applies to
  rule types whose alerts that account can read: `MESSAGE_FILTER_RULE_TYPE_IDS` in
  `common/automation_limits.ts`, today SLO burn rate (`feature_slo.read`, on stateful and
  Serverless). A row with a reason filter must set `ruleTypeIds`, all from that list, or saving it
  fails. At run time, an alert of another rule type is a non-match (`skip_reason: message_filter`).
  An alert the lookup cannot find is skipped with `skip_reason: alert_not_found`, and a lookup the
  account is denied with `skip_reason: alert_unreadable`. Both log a warning with the rule type and
  alert id, and neither fails nor retries the workflow. Missing read access usually shows as
  `alert_not_found`, since the alerts client leaves out alerts the account cannot read.

These three filters need fields only classic (Kibana rule) alerts carry, so a row that sets any of
them matches classic alerts only, and is rejected when its alert sources exclude classic alerts.

For SLO burn rate alerts, filter by action group rather than by reason where you can: the action
group is a stable id, while the reason is translated text. Both are set when the alert becomes
active. The trigger fires on status changes only, so an alert that escalates from high to critical
while it stays active does not start another run.

## Scheduled automations

Hourly, daily and weekly automation presets generate calendar-based workflow triggers. Daily and
weekly times, and inclusive hourly windows, use the saved IANA timezone and follow daylight saving
time. Custom cron execution is deferred. Unsupported schedules are ignored when loading the form
and rejected by the API.

Schedule rows store structured presets and generate RRULE directly. Daily and weekly presets use
`time` in `HH:mm` format; weekly presets also require `daysOfWeek` (0 for Sunday through 6 for
Saturday). Hourly presets optionally use `hourWindow: { start, end }` with inclusive whole hours.
All presets accept an IANA `timezone`, defaulting to UTC.

Scheduled automations require nonempty instructions (at most 5,000 characters). Each tick starts a
fresh investigation using a `manual` question subject with an `automatic` trigger type, so normal
automatic-investigation quotas apply. An assessment that finds no issues still creates a conversation.
The Investigate/Ask selector does not select a different execution path.

The **Run** item in an automation's row menu and details **Actions** menu immediately requests a
run of its saved scheduled investigation. Only enabled, schedule-only automations can be run
manually. Disabled automations and those with alert or Slack triggers, including mixed triggers,
show a disabled Run item with an explanation. Enable a disabled automation before running it.
With the default `drop` overlap policy, Run is also disabled while the automation has a pending,
running, queued, or waiting execution, or a linked investigation still running after dispatch ends.
Open menus check live activity independently of the history range and poll every five seconds to
re-enable Run after completion. A just-accepted execution is
tracked directly before it appears in search. Saved `queue` and `cancel_in_progress` policies still
allow another manual request; workflow concurrency remains authoritative for concurrent callers.
Run is disabled when the daily manual or total investigation quota is reached, with a tooltip
showing which limit blocks it and when the UTC window resets. Open menus refresh quotas every
five seconds, including after asynchronous admission or a window reset. Automatic-investigation
and per-automation limits do not block manual Run. Server quota enforcement still handles races.

The caller needs Nightshift management, bound-workflow management, and Workflows execution
permissions. The run uses the automation service account, saved instructions, scope, destination,
timeout, and overlap policy. It creates a fresh investigation, bypasses the per-automation budget,
and follows existing manual investigation quota enforcement. History shows it as Manual with the
initiating user's display name and a link to the investigation. Ordinary Workflows UI runs retain
their existing accounting; caller-supplied metadata cannot grant manual accounting.

The automation's enabled state continues to control its backing workflow and scheduled triggers.
Run requires the saved workflow to be enabled, valid, and bound to the automation service account.
Missing or invalid configuration must be repaired by saving the automation. A manual run leaves the saved workflow
YAML, schedule, and next scheduled time unchanged.

`runtime.dailyDispatchLimit` caps the new investigations an automation opens, per space and UTC day.
Attempts that continue an open investigation and starts with the `manual` trigger type do not count
and are never blocked, even when the limit is reached. For an automatic attempt that would open a new
investigation, the investigation client charges the automation budget, then the global
investigation quota (see "Daily investigation limits" below). Each charge is the check: the budget slot is reserved atomically, so
overlapping runs across Kibana instances cannot exceed the limit. An attempt denied by either limit
creates no investigation and appears as skipped in automation history: with reason `daily_limit`
when the automation limit denies it, and with reason `investigation_limit` when the global quota
denies it. The automation limit is checked first, so `daily_limit` wins when both are reached. When
the global quota denies an attempt, the client gives back the automation slot. The client also gives
back both slots when the attempt loses the subject claim to a concurrent start and continues that
investigation instead. The global quota check fails closed:
a missing callback, a timeout after ten seconds, or an error denies the attempt. An
attempt that fails after claiming its subjects keeps its slot: the claim stays live for two minutes,
and an attempt that joins it in that window continues the claimed investigation and gives back only
its own slot, so the investigation counts once. An attempt whose claim fails part way also keeps
both slots. The claims it wrote are removed, but a concurrent start can join them before the
removal, and a failed removal leaves them live. Keeping the slots means the count never falls below
the number of investigations; a retry after such a failure is charged again. A failure while the investigation runs does not give
back either slot. The limit is at least 1, and an omitted limit allows unlimited new investigations.
To stop automatic investigation starts, disable the automation. Changing the limit takes effect on
the next attempt.

The optional `runtime.timeoutSeconds` bounds the investigation workflow started by that run. When set,
the generated automation workflow gets an additional 60 seconds for setup and returning the
investigation result. The stored managed investigation definition and its default timeout are unchanged.

Only one schedule row is supported per automation. It can coexist with alert rows; each source has a
separate guarded investigation step. Alert publication opt-in and alert snapshot resolution are
separate work. Existing saved schedules activate on their next valid save or enable action, with no
automatic workflow rewrite at deployment.

## Alert ingress telemetry

The `nightshift-alert-entered-pipeline` EBT event is emitted when a new externally ingested
Alerting v2 episode or an Elastic-configured Alerting v2 rule episode enters Nightshift. It contains
only `alert_source`, the opaque `fingerprint`, `group_hash`, `space_id`, `source_kind`, and
`sampling_probability`; it never includes alert titles, messages, tags, or customer alert data.
`alert_source` is `internal` for Elastic-configured rules and otherwise the sender-provided
integration identifier. Because an external writer may also send `internal`, `source_kind`
distinguishes rule alerts from external alerts. Significant Events are excluded because they have
separate ingress telemetry.

`fingerprint` identifies the alert series across telemetry events and is
`sha256(space_id:source:rule_id:group_hash)`, with an empty `rule_id` for external alerts. Rule
alerts need the rule id because their `group_hash` is only unique within a rule. `group_hash` is
the Alerting v2 series key as written, so the event can be joined back to `.rule-events`. Later
events about the same alert must derive `fingerprint` with the exported `toAlertFingerprint`.

Volume is bounded with deterministic 10% sampling by fingerprint. Every episode in the same alert
series therefore makes the same sampling decision, and consumers can use `sampling_probability` to
weight sampled counts.

## Alert identity on investigation telemetry

The `nightshift-investigation-started` and `nightshift-investigation-skipped` EBT events identify
the alert that triggered the run, so runs can be counted per alert source and joined back to the
alert. The triggering alert is the subject of the run, or the only alert it carries. All four fields
are absent when no alert triggered the run:

- `alert_version`: `v1` for a classic alert, `v2` for an Alerting v2 episode. Classic alerts carry
  none of the fields below.
- `alert_source`: the episode's `source`: `elastic.significant_events`, `internal` for
  Elastic-configured rules, or the sender-provided integration identifier for external alerts.
- `source_kind`: `significant_events`, `elastic_configured` when the alert has a rule, otherwise
  `external`. An external sender may also use `internal` as its source, so use this field to split
  rule alerts from external ones.
- `fingerprint`: for Significant Events, the `event_id`, which joins to `fingerprint` on
  `nightshift-agent-tool-event-create`, `nightshift-agent-tool-event-write`, and
  `nightshift-event-status-changed`. A create or write that failed before it had a persisted
  caller-visible ID may omit it. Otherwise `sha256(space_id:source:rule_id:group_hash)` from
  `toAlertFingerprint`, with an empty `rule_id` for external alerts, because a rule's `group_hash`
  is only unique within the rule. Any other event about the same alert series must derive it with
  the same function.

`trigger_type` on the started event separates automatic from manual runs. No alert title, message,
tag, or other customer alert content is sent. The skipped event also carries `event_id`, the
Significant Event behind the run, whether it is the subject or the source of the triggering alert.

Completion is reported by `nightshift-investigation-ended`: join the started event's
`workflow_execution_id` to its `parent_workflow_execution_id`. A timed-out or cancelled run sends no
ended event.

## Requirements

Nightshift investigations are being moved onto the shared `agenticInvestigations` plugin (an investigation is an Agent Builder conversation) and its proposed actions onto the `proposals` plugin. Both are optional dependencies and disabled by default:

```yaml
xpack.agenticInvestigations.enabled: true
xpack.proposals.enabled: true
```

They are **not** enabled in any serverless or stateful default config yet. Enabling them adds visible surface (Kibana features in role management, workflow step types, the proposals managed workflow), so that waits until the shared investigation experience is ready. Until then, environments that run Nightshift (for example customer zero) enable both in their own config, and local development adds them to `config/kibana.dev.yml`. When either plugin is disabled, Nightshift investigations report themselves unavailable.

### Privileges

The `agenticInvestigations` and `proposals` routes require the `read_investigations`, `manage_investigations`, `read_proposals`, and `manage_proposals` API privileges. The Nightshift feature grants them, so a Nightshift user does not need the `agenticInvestigations` or `proposals` feature privileges to call those routes:

| Nightshift privilege | Grants                                                                               |
| -------------------- | ------------------------------------------------------------------------------------ |
| `all`                | `read_investigations`, `manage_investigations`, `read_proposals`, `manage_proposals` |
| `read`               | `read_investigations`, `read_proposals`                                              |

These API privileges are not scoped to Nightshift: they cover every agentic investigation and proposal in the space, including those created by other solutions, plus the investigation routes that share `manage_investigations` (status, assignment, impact, user profile suggestions).

Starting an investigation also needs Agent Builder `all` (the start route's own requirement), execute access to workflows (the start runs the investigation workflow as the caller), and read access to connectors (availability checks that an inference connector exists for the investigation agent). The Scout write-path tests run with exactly that role.

`read_investigations` lets a user with Nightshift `read` get, list, and count investigations through the shared query API; every write still needs `manage_investigations`. UI capabilities are scoped to the feature that owns them, so capabilities like `agenticInvestigations.showInvestigations` and `proposals.showProposals` still need the `agenticInvestigations` and `proposals` features. Opening the investigation conversation in Agent Builder still needs the Agent Builder feature privileges.

### Proposals that run a workflow

The findings recorder's final pass proposes up to three actions. By default each is a to-do: the analyst carries it out and marks it applied. A proposal can instead run a workflow the space's users wrote, once someone approves it. The recorder is shown every workflow in the space that:

1. carries the `action` tag;
2. declares `consts.actionMetadata` with at least `name` and `approvalPolicy: always-gate`. Workflows with any other policy are left out, so every run the recorder proposes waits for a person to approve it;
3. takes one `actionInput` object on its manual trigger, whose properties are the workflow's parameters (describe each, the recorder fills them from the findings);
4. ends in a `workflow.output` step.

When one fits a proposal, the recorder sets its id and input. Approving the proposal runs the workflow as the person who approved it. Managed action workflows (another solution's) are not shown. A proposal naming a workflow the catalog did not list, or with an input the workflow refuses, is not written; the failure is logged. See the proposals plugin README for the action workflow contract.

The approve dialog shows what will run: a link to the workflow, and under **Input parameters** (collapsed) the exact `actionInput` the recorder filled in. Once the workflow has run, the dialog also links to that execution, so the analyst can see what it did and what it returned.

**Use this for low-harm actions only for now**, such as opening a case or an issue, or paging someone. The input is written by the model from findings that come from logs, so it is only checked against the workflow's input schema. The workflow and input are not re-checked at approval time, and nothing stops two investigations from proposing (and two people from approving) the same action. Do not wire up rollbacks, restarts or other changes to production systems until those checks exist. Where an input names a target (a cluster, namespace or service), constrain it with `enum` or `pattern` instead of a free string.

## Service accounts

Nightshift runs investigations only as the agent service account, `nightshift_agent`. There is no fallback that runs them as the user who starts them, so a space can use Nightshift only after an admin sets it up. Until then, every Nightshift page shows the onboarding with "Enable Elastic Nightshift" as its first step: users with `manage_security` and the Nightshift Manage engines privilege get the button, others are told to ask an administrator, and the step says so when service accounts are turned off. The plan and the remaining PRs are tracked in elastic/obs-execution#570.

### Accounts and roles

There is one account of each kind per deployment, shared by every space. Each holds a role that Nightshift never creates or changes. On Serverless, where Nightshift ships, the roles are elasticsearch-controller predefined roles, whose names start with `_`. Stateful Elasticsearch has no such roles, so on stateful they are created by whoever sets up the deployment, named like the account. Their definitions are in `common/service_account_roles.ts`. Scout tests and evals create them with `ensureNightshiftServiceAccountRoles`, so they also run against Elastic Cloud Hosted.

| Account name | Role (stateful / Serverless) | Used by |
|---|---|---|
| `nightshift_agent` | `nightshift_agent` / `_nightshift_agent` | Investigations, their sandbox tools and Agent Builder hooks |
| `nightshift_automations` | `nightshift_automations` / `_nightshift_automations` | Automation workflows |

The roles cover every space. Where an account acts is decided by the workflows bound to it, which are installed per space.

### Setting up a space

On a local stateful stack, create the roles once (Serverless has its own):

```bash
node -r @kbn/setup-node-env x-pack/solutions/observability/plugins/nightshift_investigations/scripts/create_service_account_roles.ts
```

Pass `--es-url` and `--auth` for a stack that is not on `http://localhost:9200` with `elastic:changeme`.

On a local Serverless project (`yarn es serverless --projectType observability --productTier complete` and `yarn start --serverless=oblt`) the roles come from Serverless itself, and Kibana presents the project type's UIAM certificate (`kibana_serverless_observability.crt`, elastic/kibana#299809), without which UIAM lists no accounts and refuses to let Kibana run as one. One setting is still needed:

- `--server.publicBaseUrl=http://localhost:5601`, so the investigation's `kibana.request` steps reach Kibana instead of a cloud URL that does not resolve locally.

Then enable service accounts and set the space up:

```yaml
xpack.security.serviceAccounts.enabled: true
xpack.encryptedSavedObjects.encryptionKey: '<32+ characters>'
```

```
POST /internal/nightshift/investigations/service_account/_enable   # manage_security, Nightshift manage and Manage engines
GET  /internal/nightshift/investigations/service_account           # status, read_nightshift
POST /internal/nightshift/investigations/service_account/_disable  # teardown, same privileges as _enable
```

Only the service accounts backend assigns account ids: `kibana/<name>` on stateful, a generated id on Serverless (UIAM). So the caller finds or creates the accounts first, as the current user, with `ensureNightshiftServiceAccounts` from `common`, and passes their ids to `_enable` as `{ "serviceAccountIds": { "agent": "...", "automations": "..." } }`. The setup step in the app does both on one click.

Every space does that: the account directory is the one source of which account a space binds to, so an account recreated outside Kibana is picked up on the next setup. The accounts are shared, so the lookup finds the ones the first space created and later spaces reuse them. `ensureNightshiftServiceAccounts` lists the accounts by name and reuses one Kibana can run as. It creates a missing account only after checking that its role exists, so a stateful deployment without the roles gets a clear error instead of an account without privileges.

`_enable`:

1. Refuses with 400 when service accounts are off, 403 without `manage_security` or the Nightshift Manage engines privilege, and 404 when the space does not exist, before writing anything.
2. Installs the investigation agent, and the assistant agent where it is enabled, if the space does not have them yet, and binds both to the agent account, so every run of them - a workflow's, a hook's or a user's chat - executes as that account. The assistant is bound too because it is the agent users pick in the Agent Builder UI and it runs the investigator's tools, connectors and sandbox, which an unbound one would run as the caller. This happens before any workflow is installed, since installing the entry point is what makes the space read as set up: a failed binding cannot leave a setup that looks done. The decision-tree reinforcement agent stays unbound - only `nightshift.decisionTreeReinforce` runs it, through `agents.runAgent`, which runs it as that step's workflow and never consults a binding.
3. Installs the space's bound workflows with `settings.run_as` set to the agent account, the entry point `system-nightshift-investigation-bound-<space>` last. The entry point also keeps the automations account's id, as its `automationsServiceAccountId` template value. A setup that fails part-way leaves the space reading as not set up. A failed install names the workflow.
4. Turns bound workflows an admin disabled back on.
5. Checks that every installed workflow is bound to the agent account and that the entry point is enabled, and fails otherwise.

Setups of one space run one after another. `_enable` is idempotent: running it again repairs a space whose workflows were removed, disabled, or bound to another account. A workflow can only be bound from an authenticated request with `manage_security`, so setup cannot happen at startup. On later boots, the dynamic-workflow upgrade reuses the existing bindings.

A space counts as set up when its entry point is installed, enabled and bound to an account; that account is the space's agent account, and every other bound workflow has to run as it too. Each space keeps its own ids, so spaces are set up independently. `_disable` unbinds the investigation and assistant agents and uninstalls the space's bound workflows, and keeps the accounts, which other spaces share. The agents go first, so a space never reads as removed while its agents still run as the account. Because Agent Builder refuses every binding change while service accounts are off, `_disable` refuses with 400 in that state whenever the agent is installed, and uninstalls nothing; a space whose agent was never installed is torn down normally.

### Spaces other than the default (`nightshift.multiSpace.enabled`)

Nightshift is set up and runs in the default space only, unless the `nightshift.multiSpace.enabled` feature flag is on. With it off, writes in another space answer 400, except the ones that take a space down.

Turning the flag off is not a kill switch: it tears nothing down. A space set up while it was on keeps its bound workflows, scheduled automations and Significant Events workflows enabled, and each of their runs fails with 400 until the space is taken down. Take every non-default space down before turning the flag off:

```
POST /s/<space>/internal/significant_events/maintenance/_pause           # stops scheduled discovery and continuous onboarding
DELETE /s/<space>/internal/nightshift/sources/{sourceId}                 # per source, retires its rules and knowledge indicators
POST /s/<space>/internal/nightshift/investigations/service_account/_disable
```

These stay allowed in every space, as does removing a source while the flag is off.

### What setup changes

- Starting an investigation, automatic significant-event investigations, and the investigation agent's Agent Builder availability require `xpack.security.serviceAccounts.enabled` and the space's bound entry point.
- The investigations client starts the entry point with `triggeredBy: nightshift-investigations` (`NIGHTSHIFT_INVESTIGATIONS_TRIGGER_SOURCE`). The entry point fails any other run, so the generic workflow run API cannot start an investigation as the agent account.
- The entry point calls the global `system-nightshift-investigation` with `run-as-mode: inherit`. A change to the investigation YAML updates that one global copy on the next boot.
- `_ensure` rejects any run that does not execute as the agent account. Anyone allowed to run workflows can start the global investigation directly, but such a run executes as them and fails before it touches an investigation.
- The Slack thread workflow is installed per space, bound to the agent account (`system-nightshift-slack-thread-bound-<space>`), and no longer globally. It only runs when a `slack2.message` event starts it.

### Automations

An automation's workflow runs as the space's automations account (`settings.run_as`), the one kept on its entry point when the space was set up, so it keeps working whoever created it. Its `nightshift.triggerInvestigation` step starts the investigation through the space's entry point, which runs it as the agent account.

The workflows plugin requires `manage_security` for every create, update and delete of a workflow bound to a service account. Creating, changing (including enabling or disabling) and deleting automations therefore requires `manage_security` in addition to Nightshift manage, and the routes refuse other callers before writing anything. The Automations page shows the edit actions disabled for them, with a callout that says why. Creating or changing an automation also requires the space to be set up. `_enable` binds automations that already exist. When service accounts are off, automations keep running as their authors.

#
### Deleted automation workflows

Generated automation workflows remain editable during TP. If one is deleted, open the automation
flyout and choose **Repair** to recreate it from the saved configuration. Repair leaves the automation
paused; enable it explicitly afterward. Previous runs no longer appear in its run history. Pause and
Delete remain available without repair. This is a temporary workaround pending workflow lifecycle
support; it does not preserve historical workflow associations.

## Agent Builder hooks

Agent Builder starts hook workflows with the request of the agent run, and the workflows engine runs a workflow started that way as the original caller. The investigation agent and the decision-tree reinforcement agent therefore always name the space's bound hook entry points, so hooks run as the agent account:

- `system-nightshift-sandbox-materialize-workspace-bound-<space>`
- `system-nightshift-agent-optimize-bound-<space>`
- `system-nightshift-decision-tree-hydrate-bound-<space>`

Each calls its global hook with `run-as-mode: inherit`. A hook entry point only runs when Agent Builder starts it as a hook (`triggeredBy: agent-builder-hook`, which only server code sets), so nobody can run it directly with made-up round content and plant knowledge as the agent account.

There is no fallback to the global hooks. Setup installs the three entry points, and a space without them cannot run Nightshift at all: availability requires the bound investigation entry point, so a run that reaches a hook is always in a set-up space.

The decision-tree reinforcement agent is shared: everyone can run it, so agent optimize can run it as the agent account, and only admins can change it. Agent Builder still hides it from UI listings, and its submit tool writes decision trees as the caller.

## How investigations are stored and run

An investigation is an Agent Builder conversation with the `investigation` template. The investigation id is the conversation id. The `agenticInvestigations` plugin owns everything around it:

- **Subjects.** What is investigated: alerts (with their snapshot), significant events, questions, and Slack threads. Each subject has its own document and attachment.
- **Impact, hypotheses, and proposed actions.** The agent records these.
- **The query API.** `GET /internal/investigations/investigations[/{id}]`, used for reads.

### Starting an investigation

The start route, the `nightshift.triggerInvestigation` workflow step, and `client.start` work out which subjects the start covers. For an alert, that is one subject per alert in `context.alerts`.

If any of those subjects is part of an open investigation that the caller owns, the start continues that investigation. When several match, the most recently updated one wins. The new subjects are added to it, and the agent gets a follow-up brief describing the new alerts.

If none match, the start claims the subjects for a new investigation id. That way, of two concurrent starts for one subject, the second continues the first. Closed investigations never match. One start always lands on exactly one investigation.

#### Daily investigation limits

The investigation quota is kept by this plugin in two hidden saved objects (the settings and a daily ledger) and set on the Nightshift settings page, through `GET` and `PUT /internal/nightshift/investigation_quotas`. Changing the limits takes the manage and configure privileges in all spaces. It has three deployment-wide limits per UTC day. A limit of `null` is unlimited, and one switch turns enforcement of all three off and on without losing their values (runs are still counted while it is off):

- automatic investigations (`trigger_type: automatic`, all automations combined), default 5;
- manual investigations (`trigger_type: manual`: the start API behind the homepage and the CLI, and Slack mentions), default 5;
- all investigations, default 10. It can be lower than the other two added up.

A start is charged to the limit for its trigger type and to the limit for all investigations. A start denied by either limit leaves both counts unchanged and fails with 429, with a message naming the limit that was reached. The quota only counts starts that open a new investigation. It is checked after the subject matching and before the claim, so a follow-up on an open investigation is never denied, and a denied start claims nothing.

A Slack mention of the Nightshift assistant or investigation agent that opens a new Agent Builder conversation is charged as a manual start, through an Agent Builder on-before-new-conversation hook (`registerOnBeforeNewConversation`). The hook runs after the caller is authorized to run the agent and before the conversation is written, and never for a replayed delivery. The slot is given back when the turn is refused before it writes anything (a failed or duplicate execution record, or a busy or conflicting conversation write); after any other failure it stays taken. A mention in a thread that already has a conversation is not charged. A denied mention is refused with 429, or with 503 when the quota check is unavailable, and leaves nothing behind.

The start then runs the `system-nightshift-investigation` workflow with `investigation_id` and the new subjects, and returns `{ investigation_id }`. It does not write to the investigation itself. The workflow's `_ensure` step does all of that:

- creates the conversation;
- records the subjects;
- reopens a closed investigation.

Until `_ensure` has run, the shared GET for a new investigation returns 404. That gap is usually a few seconds.

### Titles

Agent Builder titles the investigation. `_ensure` creates the conversation without a title, so it carries Agent Builder's `New conversation` placeholder, and Agent Builder generates the title from the first round's message when that round ends. Until then the shared API reports `title_pending: true`, and the shared UI names the investigation after its first subject's rule name when that subject is an alert, or else "New investigation".

The `title` of the start route, the `nightshift.triggerInvestigation` step, and the investigation workflow is not stored as the title while the run works: Agent Builder titles the investigation from its first round. The start passes it on as the workflow's `title` input. When the run fails, times out or is cancelled before Agent Builder titled the investigation, the failure handler and the failure sweep make that input the investigation's title, so lists show and search it instead of the placeholder. A later run that succeeds keeps that title, because Agent Builder titles only an untitled conversation. The `_slack_thread` route's `title` is the generated title, or until then a headline from the thread's question.

The workflow's concurrency key is `investigation:<id>` with a `queue` strategy, so runs of one investigation never overlap. The investigation reads as in progress while its agent runs.

### Reading investigations

Readers use the shared query API: the Nightshift landing page (list, severity counts, cards from `agenticInvestigations.InvestigationCard`, Agent Builder's conversation details flyout for one investigation), the significant-event flyout (`@kbn/investigation-output`), the alert "Investigate" action (list by `subject_id=<alert id>`), and significant events' investigation status route.

Nightshift does not delete investigations. The Significant Events reset leaves the investigation conversations and their shared data (subjects, claims, impact, hypotheses) alone: Agent Builder has no cross-space delete, and the shared data has no owner that would limit a sweep to Nightshift's investigations.

### Continuing an investigation

Investigations are public conversations, and Agent Builder lets anyone who can converse in one write its subjects, metadata, and attachments. So any identity that can read an open investigation continues it: a workflow step, its automations, the Slack thread workflow, and a user over HTTP all add to the same investigation.

### Slack threads

`POST /internal/nightshift/investigations/_slack_thread` finds a thread's investigation by its `slack_thread` subject, keyed by the Relay's thread key `slack:<T>:<C>:<ts>`. A Slack-trigger automation records the same subject for the message that started it, taking the key from the event's `externalConversationId`. It does not set or read the Agent Builder conversation origin: Agent Builder sets that when the Slack relay calls its callback converse API, and a relay chat about the same thread may carry it.

With `create`, the route creates the investigation as the identity that runs the Slack workflow. The new investigation has the thread as its subject, claimed so that concurrent creates for one thread agree on one investigation. The thread's status message is recorded on that subject as `slack.status_message_ts`.

The subject's summary is the message that started the thread, as plain text, not the automation's name. Its `slack.permalink` opens the thread in Slack's web client (`https://app.slack.com/client/<T>/<C>/thread/<C>-<ts>`), since Slack's documented message link needs the workspace domain, which events don't carry. A thread recorded without a link gets one on its next `_slack_thread` call.

The Slack connector delivers each event at least once. The workflow passes Slack's event id as `event_id` and its own execution id as `execution_id`, and the route records both on the thread's subject in `slack.seen_events` (the latest 50). An event another execution already recorded is answered with `duplicate: true`, and the workflow skips it; the same execution asking again, for example on a retried step, is not a duplicate. A run whose investigation failed calls the route again with `release_event: true`, which removes the event as recorded for that execution, so a redelivery of the event is handled. The workflow runs one call per thread at a time, so two deliveries of one event cannot race each other.

## Sandbox connectors

The investigation agent reaches external systems from its sandbox through Kibana connectors. A connector is usable from the sandbox when the actions plugin reports it as sandbox capable and the caller can execute it; the sandbox bash tool then injects the connector's config and auth headers as `CONNECTOR_*` environment variables for one command (see the actions plugin's `getSandboxCredentials`).

## Notifications

Investigation starts can include up to 5 `notificationDestinations`. Each uses the generic envelope `{ type, connector_id, params }`, with optional `automation_id` and `automation_name` provenance. `params` is a JSON object limited to 4096 serialized characters, three container levels including the root, and 20 entries per object or array; keys are limited to 128 characters. Workflow YAML validates the envelope; notification handlers validate connector-specific params before execution starts, when recovering workflow inputs, and when preparing delivery. Unsupported types are rejected at runtime. Delivery fields are server-owned and rejected in destination input.

Slack is the currently supported notification type. It accepts `params: { channel, thread_ts? }`: `channel` must contain 1–500 characters and `thread_ts` at most 100. `thread_ts` is the parent message ID used for thread replies. Channel-mode Slack automations require a destination.

Automation run details show the recorded Slack delivery outcome for each destination, including the phase and time. A destination that needs reconnecting includes instructions to connect it in Slack settings. The investigation overview shows a dismissible callout if the latest findings delivery to any destination failed. When Nightshift can identify the originating automation run, **View details** opens that run. For replies handled separately by the Slack thread workflow, a failed final post appears in that workflow's execution history.

The automation UI's Channel action uses the Elastic Slack app by default. A saved connector can be supplied through `completion.connectorId`; editing or cloning the automation preserves that selection. Removing the Slack action clears its action and destination and removes notification destinations from the regenerated workflow. Direct-message actions and Slack-source thread actions remain separate follow-up work.

```json
{
  "notificationDestinations": [
    {
      "type": "slack",
      "connector_id": "my-slack-connector",
      "params": { "channel": "#alerts", "thread_ts": "1759190400.000100" }
    }
  ]
}
```

Destinations and delivery history live in a hidden, readonly `nightshift.notification_routing` attachment backed by its own index. Endpoints are deduplicated by type, connector ID, and canonical parameters while retaining automation attribution. The 5-association limit applies to retained endpoints and automation identities, not execution or attempt history. The started phase, or an early failed phase, adds destinations and freezes each execution's participants; explicit follow-up executions notify all retained destinations.

The investigation workflow sends a started message, stores its confirmed Slack thread reference, and replies with completion or failure. Later executions leave the destination's root message unchanged when they start and edit it when they complete or fail, so a destination keeps one message in its thread and shows the previous findings while a follow-up runs. An explicitly supplied parent timestamp is also supported. Failure delivery initializes routing even before the started step runs. A failure without an existing or explicit thread posts directly to the configured channel and stores its confirmed thread reference. Terminal delivery selects one persisted outcome, preventing contradictory completion and failure messages.

The managed failure sweep runs every five minutes and stores its checkpoint in ordinary workflow output. It pages through a fixed time window, then retains a completed time watermark so subsequent sweeps query new failures with a ten-minute overlap rather than all retained history. The overlap tolerates delayed search visibility; terminal recovery writes with a new finish timestamp enter a later window. Writes backdated beyond the overlap are not guaranteed to be discovered. Reporting failures keep the page cursor before the first failed candidate for up to three sweeps, tracked in the checkpoint, while an additional recent-failure query prioritizes fresh outcomes during a backlog. After that candidate blocks three sweeps, the sweep logs the unresolved execution and advances; its reporting may remain incomplete. The overlap can revisit it while it is still recent. Explicit investigation-not-found results are skipped without holding the cursor; failed creation is retained as a recovery error. Timeline read/write failures remain retryable after subject recovery and execution association. Slack delivery still proceeds if conversation recovery fails, and confirmed delivery claims prevent duplicate messages during retries.

Each execution, destination, and phase is claimed as `unconfirmed` before connector execution. The shared attachment factory handles versioned writes, and the connector executes once using workflow authentication, the investigation's space, and the abort signal. A confirmed message timestamp produces `sent`; connector error responses and cancellation or deactivation before posting produce `failed`; exceptions, cancellation during posting, and missing timestamps remain `unconfirmed`. Replay skips all existing attempts. An uncertain root blocks automatic root recreation across later executions; a definitely failed root may be attempted again by a later execution.

Routing readers preserve additional fields, including nested fields, when updating documents written by newer versions. Stored phases and attempt statuses accept bounded unfamiliar values; operation inputs still validate supported phases. An unfamiliar terminal phase stops delivery for that execution. An unfamiliar attempt status retains its claim and counts as `unconfirmed` for the requested phase. An unfamiliar root-delivery status also blocks automatic root recreation unless a thread is already confirmed. Invalid required fields still fail validation instead of resetting the routing record and losing delivery history. This supports additive format changes; changes to required field types still need a coordinated rollout.

The `nightshift.sendNotifications` step validates the persisted workflow execution and its investigation binding, and reads the investigation (title, severity, summary, impact, first pending proposed action) through the shared query API. Until Agent Builder titles the investigation, messages use the run's `title` input. Investigation and execution IDs may differ for explicit continuation. It returns persisted `sent`, `failed`, and `unconfirmed` counts for the requested execution and phase; full diagnostics are available through authorized attachment reads. Notification-step failures continue the investigation workflow, while persistence failures stop further posts within that step. There is no automatic claim expiry, resend, or routing-document cleanup on investigation or space deletion. A confirmed root post from the Elastic Slack app claims its thread as a `slack_thread` subject using the thread key the Relay returns, so a mention or reply in it continues the investigation. The root post also becomes the thread's status message, so a reply edits that one message instead of adding another. That edit renders without the automation line. Posts through a custom Slack connector and replies under a caller-named message register nothing here; a thread another investigation holds stays with it.

### Investigation limit notice

When a limit skips a start, `nightshift.triggerInvestigation` tells Slack once per channel, limit, and
UTC day. Two limits post a notice:

- The global investigation quota skips the start with `investigation_limit`. The notice names today's
  deployment-wide limit, says new investigations resume at 00:00 UTC, and links settings in the
  workflow's space for an admin to raise it, or says "settings" without a link when no Kibana URL is
  known.
- An automation's daily limit skips the start with `daily_limit`. The notice names the automation and
  its limit, and sends an admin to the automation to raise it. Each automation has its own marker.

A run started by a Slack message hears back in its thread. Any other run posts a top-level message
to each channel its automation posts to, through that destination's connector. A run with
no channel destination, including one whose only destination replies in a thread, posts nothing. The
once-a-day marker is claimed before posting, so a failed post is not retried.

### Workflow failures

The managed investigation workflow uses `settings.on-failure.fallback` to invoke
`nightshift.handleInvestigationFailure` for model resolution, agent setup, agent pre-execution,
agent execution, and step timeout errors. Persistence has the same fallback after its explicit
retries are exhausted because step-level error handling overrides workflow-level handling.
The handler records the validated execution and subjects, creates a missing investigation conversation,
and preserves an existing conversation's open/closed state. It emits the existing failed lifecycle
trigger and uses the same notification routing and delivery claims as `nightshift.sendNotifications`.
Notification errors do not replace the original workflow error. Lifecycle trigger emission remains
best effort; Slack delivery claims suppress replayed sends.

Once the conversation exists, the handler also appends an `investigation_run_failed` timeline event
with the run's execution ID, original request when available, and failure reason. This happens before
subject recovery so an attachment error does not erase the explanation. The entry is visible in Agent
Builder even when the agent never recorded a chat round, and is available as historical context to a
later agent run. Request and reason text are each capped at 10,000 characters. A failed timeline write
is logged and does not block the existing notification path. The custom-event API assigns fresh IDs,
so replay or concurrent handling can produce duplicate timeline entries; Slack deduplication is
unchanged. Existing failed conversations are not backfilled.

Workflow-level timeout, cancellation, Task Manager interruption, and resume-scheduling failure bypass
these fallbacks. Reporting those outcomes needs a durable Workflows terminal-outcome mechanism,
coordinated with recovery (#1677), before #1820 can be closed. Future intentional-cancellation messages
should say "Investigation stopped". The separate Slack follow-up workflow's status-message editor is
unchanged; consolidating it with investigation-owned notifications remains follow-up work.

## Unexpected termination reconciliation

Enabling Nightshift in a space installs `system-nightshift-investigation-failure-sweep-bound-<spaceId>`
with the other bound workflows, so it runs as the agent service account and a failed install fails
the enable. A space enabled before the sweep was bound keeps the earlier per-space copy,
`system-nightshift-investigation-failure-sweep-<spaceId>`, which runs as the user who enabled it. Kibana
removes that copy at startup, and starting an investigation installs it again while the space has no
bound sweep. Settings shows a warning in such a space until an administrator with `manage_security`
enables Nightshift again, which installs the bound sweep and removes the earlier copy.

The sweep runs every five minutes with a four-minute workflow timeout and drops overlapping runs.
This budget covers execution reads, context persistence, and notifications; the sweep never invokes
an agent or waits for an investigation to finish. It reads
permission-filtered, non-test `failed` and `timed_out` executions of the investigation workflow and
its managed copies, then revalidates each source execution and investigation binding. It never
classifies running, waiting, or queued work as terminal. Recovery still owns that decision.

A history pass starts at the sweep copy's creation time and has a fixed upper completion-time
bound. Each run scans at most 100 records by ID and saves its cursor in normal workflow output;
the next completed sweep resumes that pass. Finishing a pass advances a completed-time watermark;
subsequent windows retain a ten-minute overlap for late-visible writes and recent retries. During a
large history pass, an additional page of at most 100 failures from the last ten minutes gets priority, overlapping
consecutive runs to tolerate scheduling and persistence delays. Reporting latency is normally the
schedule interval, but depends on scheduling and backlog volume. Workflows history retention bounds
catch-up. Failures completed before installation are not backfilled.

The reporter uses the source execution ID and its validated inputs for request context, subjects,
and notification destinations. It preserves conversation rounds and open/closed state and does not
recreate a deleted investigation known to have been accepted or ensured. A timeout has a distinct
conversation entry and Slack message; existing failure-trigger subscribers receive an unsuccessful
outcome with the original execution ID. A delayed sweep suppresses that aggregate lifecycle update
when a newer run is found in the same concurrency group, including queued follow-ups. If the group
or its lookup is unavailable, the sweep also skips aggregate lifecycle emission; per-run context and
Slack reporting still proceed. Started notifications, normal completion, and the ordinary
failure fallback remain in the investigation workflow.

Slack claims and receipts suppress repeated or uncertain external delivery. Conversation entries
are reused by execution ID, and a persisted claim limits terminal lifecycle emission to one attempt.
This is best effort: a process exit after a claim can leave delivery unconfirmed or lifecycle
emission missing. Denied writes remain denied, cancellation is outside this sweep's scope, and a
per-space schedule that cannot run requires its normal Workflows identity/scheduling issue to be
repaired. There is no new watcher service, storage index, or engine hook.

## Detection snapshot telemetry

A Task Manager task (`nightshift-investigations:detection-snapshot-telemetry`) is scheduled when an
administrator enables Nightshift, runs once a day, and is removed when the last space that has
Nightshift is disabled. It shares its lifecycle, and the enabling administrator's credentials, with
the source volume task of `nightshift_sources`. Each run sends one `nightshift-detection-snapshot`
EBT event per space that has Nightshift set up. The event holds counts only: no rule name, tag,
source name or connector name.

| Field | Meaning |
| --- | --- |
| `rules_eligible` | Enabled Alerting v2 rules of kind `alert` in the space, read with the task's credentials. Classic rules are not counted. Significant Event rules are of kind `signal`, so they are not counted either. |
| `rules_wired_in` | Eligible rules matched by the alert trigger of at least one enabled automation that has a workflow: its rule names, name pattern and tags, when its source filter admits `internal` alerts. A trigger without a rule filter wires in every rule. Severity filters are ignored, because they apply to an alert when it fires, not to a rule. |
| `rules_truncated` | `true` when the space has more than 10,000 eligible rules; `rules_wired_in` then covers the first 10,000 by name. |
| `automations_total`, `automations_enabled` | Automations in the space, of any trigger kind. |
| `automations_alert_total`, `automations_alert_enabled`, `automations_significant_event_total`, `automations_significant_event_enabled`, `automations_schedule_total`, `automations_schedule_enabled`, `automations_slack_total`, `automations_slack_enabled` | Automations that have a trigger of that kind. An automation counts once under each kind it has, so the kinds can sum above `automations_total`. |
| `connectors_configured`, `connectors_by_type` | Connectors of any type in the space, and a `{ connector_type, count }` entry per connector type id, Slack included. |
| `slack_connected`, `slack_channels_bound` | Whether the Slack app is connected, and how many channels are bound (counted over at most 20 pages). Both are per deployment, so every space reports the same values. Contributed by the Significant Events plugin; absent when its read fails. |
| `significant_event_rules`, `significant_event_rules_active` | Distinct rules backing a Query Knowledge Indicator, and how many of those rules exist and are enabled. |
| `significant_events_total`, `significant_events_open` | Significant Events in the space by current status: all of them, and those that are `active` or `recovering`. |
| `external_connectors_configured`, `external_connectors_active_24h` | Connectors of a type whose inbound events are translated into alerts, and how many of them belong to an alert source that wrote an alert in the past 24 hours. Today that is Datadog only. An alert does not name the connector that delivered it, so every connector of an active source counts as active. |
| `external_sources_active_24h`, `external_alerts_24h` | Distinct `source` values and distinct alerts in `.rule-events` over the past 24 hours whose source is neither `internal` nor `elastic.*`. An alert that closes and fires again counts as a new alert. Any workflow can write such alerts, so an active source does not need a configured connector. An alert written with the `internal` source by a workflow is not counted as external. |
| `significant_events_24h` | Distinct alerts in `.rule-events` over the past 24 hours with the `elastic.significant_events` source: activity, where `significant_events_open` is current state. |
| `knowledge_indicators_features`, `knowledge_indicators_queries` | Knowledge Indicators that are not deleted; excluded and expired ones are counted. |
| `memory_enabled`, `memory_pages` | Whether Semantic Memory is enabled in the deployment, and its active pages. `memory_pages` is absent when it is disabled. |
| `custom_context_snippets`, `sandbox_allowlist_hosts` | Entries configured in Settings. |

The Significant Events plugin contributes the Knowledge Indicator and Significant Event rule
fields through `registerDetectionSnapshotContributor`; they are absent when that plugin is not
installed or its read fails, in which case the rest of the event is still sent. A run costs a fixed
number of queries per space, plus one query per 500 eligible rules when an automation filters by
rule (none when no automation has an alert trigger, or one has no rule filter) and one per 500
Significant Event rules. A space where any other read fails sends no event for that run, so a
missing day is never a row of zeros. A run that times out reports the spaces it reached; the space a
run starts from rotates daily, so a timeout does not skip the same spaces every day.
