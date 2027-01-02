# Proposals

A **proposal** is a recommendation an agent makes and a human decides. This plugin owns the record, its API, and its workflow steps, so a Worker in any solution can create one and any solution's UI can act on it.

Consumed by AlertZero (Security) and intended for Nightshift (Observability). Nothing here is solution-specific: the plugin depends on Agent Builder and Workflows, and on nothing above them.

## What belongs here, and what does not

This plugin owns the record, the decision, and the guarantee that an approved action runs under the right identity: **as the approver** when a human approved it, and **as the caller's service account** when it was auto-approved. It does not decide what to propose, when to propose it, or whether autonomy allows skipping the human gate — a Worker does all three.

## Layout

```
@kbn/proposals-common     constants, schemas, step schemas and ids — the shared contract
@kbn/proposals-ui         the approval card's primitives, consumed by this plugin and by
                          @kbn/agentic-investigations-common's investigation flyout
server/
  plugin.ts config.ts types.ts constants.ts features.ts
  routes/ services/ storage/ step_types/ attachments/ managed_workflows/ tools/
public/
  plugin.ts index.ts types.ts
  hooks/ components/ attachments/ step_types/
```

The contract is a package rather than a `common/` directory because `@kbn/proposals-ui` needs the
proposal types too, and a package cannot import from a plugin without closing a project-reference
cycle.

## Privileges

One Kibana feature, `proposals`, shown in the Roles and Spaces pickers as **Proposed Actions**. Both privileges are declared inline on the feature:

| Feature privilege | API | UI |
| ----------------- | ------------------------------------ | ------------------------------------ |
| `all`             | `read_proposals`, `manage_proposals` | `showProposals`, `decideProposals`   |
| `read`            | `read_proposals`                     | `showProposals`                      |

So `read` can see the queue but cannot decide it. The feature carries `minimumLicense: 'enterprise'`.

### Three questions, three places

Conflating these is how proposal authorization goes wrong, so each is enforced somewhere different.

| Question | Principal | Enforced by | On refusal |
| --- | --- | --- | --- |
| May this HTTP caller decide? | The request | `requiredPrivileges` on the route | Synchronous `403` — the only place a human can be told |
| May this resumer decide *this* proposal? | The approver, whom `system-resolve-proposal` runs as | `proposals.checkDecidePrivileges`, **after the gate and before any write** | Returns `false`; the gate workflow re-parks for someone who can |
| May this execution write proposals at all? | The Worker running the step | An assert **inside each writing step** | Fails the step; a Worker without the privilege is a misconfiguration, not something to retry |

**Ordering is load-bearing.** The boolean check must precede every write inside the decision loop. If a write came first and failed instead, the gate would already be claimed and spent, the workflow would fail, and the proposal would strand with no way for a privileged approver to retry.

All checks **fail closed**, including when the `security` plugin is absent entirely: without it there is no principal to evaluate, and a workflow that cannot be attributed must not write. Workflows cannot execute steps without an identity, so an absent principal is a bug rather than a normal path.

**Not in the service.** The service is reached from routes (already gated declaratively), from steps (principal is an execution), and from other plugins through the start contract — in-process and trusted, which is how AlertZero's `ConversationProposalsService` calls `list`. Request-based authz there would mean threading a request through every call and standing up a second mechanism beside the routes'. The service stays the invariant layer instead: terminal guards, decision immutability, valid-pair enforcement, action-input validation.

**The principal differs by surface, and one of them cannot be checked.** An authenticated resume clones the resumer's API key onto the gate's task. The gate itself may still run as the caller's service account — AlertZero starts it with `run-as-mode: inherit` — so everything that acts on the answer runs in `system-resolve-proposal`, a child the gate starts with the default `run-as-mode`, which runs it under the resumer's key. The check therefore evaluates the human, and the decision is attributed to them, profile included. An **external-token resume carries no request**, so the engine wakes the pre-scheduled task under the *workflow runner's* key instead — and that identity necessarily holds `manage_proposals`, because it had to in order to create the proposal. Checking it would therefore authorize every click on a magic link, as the Worker, and record the Worker as the decider.

`hitlExternalResume.enabled` defaults to `true` and `external_resume_service.ts` handles `waitForApproval` explicitly, so this is reachable rather than theoretical. `proposals.checkDecidePrivileges` therefore takes the gate's own `respondedBy` and refuses any principal prefixed `external_resume:` outright, without consulting the privilege service — there is nothing it could usefully ask. The loop re-parks, so an authenticated approver can still decide. Enabling external channels for proposal gates needs the platform to propagate the responder's identity, not just their answer.

## Proposals

### Model

- A **proposal** is a recommendation awaiting a human decision. It lives in `.kibana-proposals` and points at the conversation it belongs to.
- An **action proposal** additionally references an **action workflow** (`actionWorkflowId`) plus its `actionInput`. Approving it runs that workflow. The workflow is usually a managed install, but can also be one the space's users wrote: the gate is a managed run, and a managed parent may execute the space's own workflows.
- A **non-action proposal** carries only its `comment` — instructions the analyst carries out themselves before approving. It is always gated: autonomy governs whether an action may run unattended, and there is no action here to govern, so `autoApprove` is ignored.
- Every proposal declares an **`origin`**: which feature produced it, so that feature's queue can show it and another's cannot. It is a closed enum, required, and fixed for the whole revision chain. See "Origin is a closed routing key" below.
- Every proposal carries a **`title`**: a short plain-text label, distinct from the markdown `comment`. Required on the record and resolved on write — the caller's own title, else the action's name, else the `DEFAULT_PROPOSAL_TITLE` constant — so a reader renders the field rather than re-deriving a fallback chain. Deliberately untranslated, like the `comment` beside it: both are stored English.
- Proposals are immutable once **decided**. An undecided proposal can still be **revised**: `revise()` supersedes the current head with a new revision that carries the correction, and the gate decides whichever revision is live when the analyst answers. The predecessor is marked `superseded` and hidden from the queue by `excludeSuperseded`, so a chain shows one live row at a time.

### Origin is a closed routing key

`origin` is a `z.enum` in `@kbn/proposals-common`, one member per producing feature. That is deliberately unlike `category`, which is an open per-solution keyword, because the two fail differently: a typo'd category still appears, as a group with a silly name, while a typo'd origin matches no queue's filter and the proposal is never seen by anyone.

Consumers filter on **exact equality** — AlertZero's queues pass `ALERTZERO_PROPOSAL_ORIGIN` and therefore never show Nightshift's or Context Engine's rows, nor a proposal raised from the standalone chat surface. So the value is a routing key every producer and consumer must agree on character for character, which is what an enum enforces and an open vocabulary cannot.

Adding a producer is a deliberate change to that enum, reviewed alongside the queue-visibility consequences it carries. Members nothing writes yet are declared intent.

It is also **immutable**: `create()` is the only writer, `revise()` and `clone()` inherit it through the spread, and `UpdateProposalParams` has no field for it. A chain therefore cannot split across two queues.

The one thing the enum cannot catch is a valid member used by the wrong producer — an AlertZero Worker declaring `nightshift` on a copy-paste. A producer can close that gap for itself by owning the value rather than asking each call site for it, which is what AlertZero does.

#### Producers may front the gate with a bridge

AlertZero's Workers do not call `system-create-proposal`. They call `system-create-alertzero-proposal`, a managed workflow that forwards every input and supplies `origin: alertzero` as a literal. The bridge declares no `origin` input at all, so there is nothing for a call site to get wrong. It forwards with `run-as-mode: inherit` when it runs as a Worker's service account, and as its caller otherwise, which is how a user's workflow reaches it.

Two properties make this safe to copy for another producer:

- **It must outlive the gate it waits on.** `workflow.execute` parks the caller in `WAITING_FOR_CHILD` for as long as the decision is held, and the engine's default workflow timeout is 6h. Because `expiresIn` is caller-configurable there is no fixed window to size against, so the bridge tracks the gate's `52w` sentinel rather than any particular deadline. A bridge that leaves `settings.timeout` unset is cancelled mid-decision, and the cancel reaches the gate, which runs no handler: the decision is lost, and the proposal is only settled `aborted` (or `expired`, once its deadline has passed) the next time it is read (see [Settling orphaned proposals](#settling-orphaned-proposals)).
- **It must re-declare the gate's `outputs`.** Callers read `steps.<step>.output.decision`, `.status` and `.proposalId`. A bridge that does not forward them leaves every one of those expressions undefined — falsy, so approval branches simply stop firing, with nothing logged.

`create_proposal.test.ts` next to the bridge pins both, plus input parity with the gate, so an input added to `system-create-proposal` fails the build rather than being silently dropped at the hop. `proposal_origin.test.ts` in the AlertZero plugin sweeps every AlertZero definition to keep the bridge the only thing that reaches the gate.

### Decision and status are two axes

`decision` records what a human concluded; `status` records where the proposal got to. They are separate fields because they answer different questions and settle at different times.

- **`decision: approved | dismissed`** — absent until someone decides, and immutable once set. Groups with `decidedBy` / `decidedAt` / `decisionMode` / `rationale` / `dismissReason`.
- **`status: pending | executing | succeeded | failed | expired | aborted | no_action`** — always defined.

The split exists because a single field could not express both: `status` has to say whether an approved action succeeded, and `decision` has to survive that outcome so the queue knows a human already answered.

Because `pending` is only ever valid while undecided, the two axes give you two distinct reads rather than one:

- **`status: 'pending'`** — undecided *and not yet settled*: "awaiting a human right now". This is what a decision queue filters on.
- **`decision` does not exist** — `status ∈ {pending, expired, aborted}`: "no human ever answered", including deadlines that passed unanswered and workflows that stopped before anyone could.

Nothing needs the second today, so only the first is exposed as a filter.

Two of the statuses exist to stop other values doing double duty:

- **`expired`** means nobody answered in time, so `dismissed` no longer has to cover both "a human declined" and "the deadline passed".
- **`aborted`** means nobody answered and the proposal ended before the deadline. Either the gate workflow stopped (cancelled, timed out at the workflow level, failed, or out of attempts), or a caller withdrew the proposal with `proposals.abortProposal` because it can no longer be applied; the `rationale` says why. Without it such a proposal read `expired` while its deadline was still ahead. A proposal with no `expiresAt` has no deadline to pass, so it can only be `aborted`.
- **`no_action`** means a human answered and nothing will execute: a dismissal of any kind, or an approval of a proposal carrying no action. It reads as "no action was executed" under both. Without it, both cases would sit at `pending` forever, indistinguishable from awaiting.

The only valid combinations, enforced by `ProposalsService.update`:

| `decision` | `status` | Meaning |
| --- | --- | --- |
| absent | `pending` | Awaiting a human |
| absent | `expired` | The deadline passed unanswered |
| absent | `aborted` | Ended before the deadline, unanswered: the gate workflow stopped, or a caller withdrew it |
| `dismissed` | `no_action` | Declined |
| `approved` | `no_action` | Accepted, but there is nothing to run |
| `approved` | `executing` | The action is running |
| `approved` | `succeeded` / `failed` | The action's outcome |

### To-do proposals

A proposal in the `todo` category (`PROPOSAL_CATEGORY_TODO`, `isTodoProposal` in `@kbn/proposals-common`) is one the analyst carries out themselves, so there is nothing to approve or decline. `ApprovalContent` offers it a single **I've applied** button instead of Approve/Decline, and shows it as **Applied** / **Marked as applied** once approved. The producer sets the category explicitly: a proposal without an action is not necessarily a to-do — it may still ask for permission, for example to run an analysis — so it keeps Approve/Decline unless it is categorised `todo`. A `todo` proposal cannot carry an `actionWorkflowId`: `create()` refuses the combination, since "I've applied" would otherwise run the action.

An analyst who marked one by mistake can take it back with **Mark as not applied** (`POST /internal/proposals/{id}/reopen`, `ProposalsService.reopen`). The decision stays immutable: the original keeps `approved` + `no_action`, a gateless successor with the same content is appended pending, and the two are linked as a revision chain (`supersededBy` on the original; `supersedes`, `rootProposalId` and `revision` on the successor). The successor is written the way `revise()` writes a revision — created already linked, then the original marked under the sequence number the call loaded — so two concurrent reopens leave exactly one successor and the loser deletes its own row. Lists that pass `excludeSuperseded` show only the successor, and "I've applied" works on it again.

#### To-dos are gateless

A to-do runs nothing and nobody waits on its outcome, so it carries no gate workflow at all. `ProposalsService` writes it and decides it directly.

- **`gate: 'workflow' | 'none'` on the document** says which lifecycle owns the proposal. It is set once by `create()` and never changes, no request body accepts it, and only an explicit `'none'` is read as gateless — a document written before the field existed, like anything else, takes the gated path. Gatelessness is never inferred from `category`, `actionWorkflowId` or a missing `workflowExecutionId`: a gated proposal without its execution id stays a fail-closed error.
- **The creator picks it.** `create_proposal.ts` — behind the start contract's `createProposal` and the `proposals.create` tool — takes an optional `gate`. Omitted, it sends `category: 'todo'` down the direct path and everything else through `system-create-proposal` as before; `gate: 'none'` sends any proposal down the direct path (see [Gateless proposals may carry an action](#gateless-proposals-may-carry-an-action)). The `proposals.createProposal` step takes the same `gate` input, and with `none` records no execution on the proposal. `create()` refuses the combinations that would strand a record: a gated proposal without an execution id, and a gateless one carrying an execution id or a deadline. A `todo` still refuses an action, gated or not.
- **`releaseGate()` keeps its name and branches inside.** For a gateless proposal with nothing to run — every dismissal, and the approval of a proposal with no action — it writes `decision`, `status: no_action`, `decidedBy` (resolved from the request), `decisionMode: manual` and the annotations in a single sequence-number-guarded write, with no resume and no `gateReleasedAt`. The first writer wins; the second gets a 409. In-process callers such as `InvestigationStatusService.setStatus` therefore dismiss a pending to-do exactly as they do a gated proposal.
- **Workflow steps cannot touch one.** `update()` — the entry point behind `proposals.updateProposal` and `proposals.settleIncompleteProposal` — refuses a gateless proposal; the direct path writes through the private `applyUpdate()` instead. The one exception is the resolve run a gateless action proposal's approval started, below. Both steps pass the calling execution, which is how `update()` tells that run from any other workflow: the release mark alone says an approval happened, not who is writing, and `settleIncompleteProposal` skips `manage_proposals`.
- **Consequences.** A to-do has no deadline, so it stays `pending` until someone decides it or its investigation is closed; deciding it needs only `manage_proposals`, not Workflows `execute`; and it emits no workflows HITL audit events. To-dos created before this change keep their gate and deadline.

#### Gateless proposals may carry an action

A producer that does not want an execution parked per proposal — Context Engine's feedback loop, which can raise many per run — creates the proposal with `gate: 'none'` and an `actionWorkflowId`. `create()` refuses it unless the action could run, with the same `ProposalsService.assertActionProposable` the creator runs before starting a gate: a workflow the space does not have or cannot read, a disabled one, one with no valid `consts.actionMetadata`, and an input its manual trigger does not accept are all refused. A gated proposal tolerates an unreadable workflow (it is gated for it, and the gate fails if the action cannot start); approving a gateless one starts the action directly, so nothing would catch it later.

The rule does not change: **an action always runs inside `system-resolve-proposal`, as the decider, after the privilege check.** Only what starts that workflow does. Behind a gate, the gate starts it once it is answered; for a gateless proposal, `releaseGate()` starts it directly when the proposal is approved:

1. **Mark.** After the same refusals as the gated path (undecided, `pending`, the shown `actionInput` still matches, an approver the decision can be attributed to), plus one for a superseded revision (with no shared gate, the decision would land on a row nothing reads), `gateReleasedAt` and the rationale are written under the loaded sequence number, so the first approver wins and `revise()` is refused from then on.
2. **Dispatch.** `system-resolve-proposal` is started with `executeWorkflow`, as the approver's request and with `triggeredBy: 'proposals'` (so its inputs stay literal), with `approved: true` and the approver's username as `decidedBy`. It is the same workflow, unchanged: it checks the approver's privileges, adopts the live revision, writes `approved` + `executing`, runs the action and settles `succeeded` or `failed`. If the dispatch throws, the mark is reverted and the error surfaces, since nothing would ever decide the proposal otherwise.
3. **Record.** The run's id is stored as `resolveExecutionId`, so settle-on-read can follow it. The run writes to the same record and either write can land first — Task Manager can claim the run before this write's refresh completes, and started from inside Task Manager the run executes inline and has already finished. So this write reloads and retries on a conflict, and `update()` re-applies the run's write when the record write is the only thing that landed under it, rather than failing the run. Both reloads wait, with a short backoff, until the write that won is searchable: `load()` searches, and a search can return the very version that just conflicted until the index refreshes. The record is skipped once the mark it belongs to is gone. Best effort — an unrecorded run still decides the proposal, and a read lifts the mark of one still undecided five minutes after the approval, since no run is on record to follow up.

The approval answers before the decision lands, as it does behind a gate. While the mark is set, `update()` accepts writes only from the resolve run — the recorded `resolveExecutionId`, or, until it is recorded, the run of `system-resolve-proposal` that this plugin started (`triggeredBy: 'proposals'`) with this mark as its `releasedAt` input, so a run a user started and a late run of an earlier, lifted approval are both refused. The run's first accepted write records it as `resolveExecutionId` if the approval has not, so from then on only that run can write, and settle-on-read can follow it even when the approval's own record gave up. `releaseGate()` refuses every other decision — a second approval would start a second run, and a dismissal would race the first one's decision. What the gated path does on a failed action — clone the proposal and park again — has no gateless counterpart yet: a gateless action proposal that fails stays `approved` + `failed`, and `clone()` refuses it.

**These checks trust the step's context.** A step reads the run's workflow id, execution id, `triggeredBy` and inputs only from its context, and a step test (`POST /api/workflows/step/test`) can override all of them through `contextOverride`. A user who can test steps can therefore pass for the resolve run, or for a gated proposal's own run in `settleIncompleteProposal`. Until the workflows engine stops `contextOverride` from replacing identity fields ([follow-up](https://github.com/elastic/kibana/issues/307668)), these checks refuse ordinary runs, not a deliberate impersonation. Writing through `proposals.updateProposal` still requires `manage_proposals`, which can decide the proposal anyway.

Note the consequence for an undecided proposal: `expired` and `aborted` are its *only* terminal statuses, since every execution state requires an approval. A malfunction before anyone decided therefore settles as "no decision was reached" rather than as a failure. When a settle has to pick between the two without being told, it reads the deadline (`undecidedEndStatus` in `@kbn/proposals-common`): `expired` once `expiresAt` has passed, `aborted` before it.

Two independent guards replace what used to be one terminal check: a status cannot *change* once it is `succeeded | failed | expired | aborted | no_action`, and a `decision` cannot be overwritten once set. They are independent because the axes settle independently — the decision guard is what refuses a second approver on a proposal that is still `pending` behind the gate.

Re-writing the *same* terminal status is deliberately allowed, so settling stays idempotent. The workflow's failure handler records `failed` on a record the loop may have already failed — if the clone step throws after `record_action_failure` succeeded, say — and refusing that would replace the real error with a conflict about recording it.

**`expired` is persisted but expiry is also computed.** Between the deadline passing and the loop settling the record there is task lag during which it still reads `pending`. The computed `expired` flag on the read model is for the UI; persisted `status: expired` is the durable settlement.

`supersededBy` points at the proposal that replaced this one — written when a failed action is re-offered as a fresh proposal. The queue filters superseded records out so a chain of retries appears once rather than per attempt.

### Conversation history

Creation, revisions, and failed-action retries each attach their own proposal to
the conversation after the proposal writes succeed. Attachment writes are
best-effort: failure logs a warning without failing the proposal operation.
Existing conversations are not backfilled.

Each card reads its own proposal. Replaced cards retain their original content,
show a replaced notice and disabled decision buttons, and do not redirect to the
successor. Replacement navigation is deferred pending Agent Builder support.
The agent receives the replaced proposal as historical and non-actionable, with
the successor ID when available. Queue views continue to show only the latest
proposal.

#### Decision entries (opt-in)

A solution can have each decision on a proposal noted in its conversation, as a
`platform.proposal_decided` conversation event: applied (a to-do marked as
applied), approved, declined (with the reason and rationale), or reopened (a
to-do marked as not applied). The chat shows it like a message from the person
who decided, and the agent reads it as a status note, so it does not propose
the action again.

It is off by default. A solution opts in the agent its conversations run on,
from its plugin `setup()`:

```ts
plugins.proposals?.noteDecisionsInAgentConversations('nightshift.investigation');
```

The opt-in is keyed on the conversation's agent rather than the proposal's
`origin`, because an agent chooses the origin itself when it calls
`proposals.create`. Nightshift opts in its investigation agent; AlertZero does
not. To check the agent, the service reads only the conversation's `agent_id`
as the internal user, once per conversation per Kibana node, and reads nothing
when no agent opted in.

- The entry is written after the decision, as the deciding user, and is
  best-effort: a failure logs a warning without failing the decision.
- Only decisions get an entry. An action's result (`succeeded` / `failed`), an
  expiry, and an abort do not.
- The chat shows the entry on its next poll, which Agent Builder runs for
  shared and public conversations.

### The revision chain

A proposal that is still undecided can be corrected rather than dismissed and
re-offered. `revise()` writes a new revision, points the predecessor at it with
`supersededBy`, and marks that predecessor `superseded`; both rows carry the same
`rootProposalId`, so the chain is one query rather than a pointer walk. Only the
head is live: `excludeSuperseded` hides the rest from the queue, and `revise()`
refuses a proposal that is already superseded, decided, expired or aborted, so a chain
cannot fork and cannot be extended past its deadline.

The gate does not re-park on a revision. It stays parked on the *original*
execution, and the decision is applied to whichever revision is live when the
analyst answers — `proposals.getLatestRevision`, called after the resumer is
authorized and before any write, resolves the carried id to the chain head. An
approval therefore carries the `actionInput` of the revision the approver was
shown, not the one the Worker first proposed.

That only holds if the chain stops moving once the approver has answered. The
gate writes the decision after it adopts the head, so a revision landing between
the resume and that write would be the one executed. `releaseGate` therefore
stamps `gateReleasedAt` before it resumes, under the sequence number it loaded
the proposal with, and `revise()` refuses a proposal carrying it. Whichever of
the two writes second conflicts: a revision that lands first makes the release
refuse, and one that lands after is refused itself. A `revise()` that passed its
checks just before the mark has already created its successor, which stays live
until its lost predecessor write retires it; `getLatestRevision` sorts the
released row first, so the gate cannot adopt that successor in the meantime.
The mark is lifted only when
the engine turns the resume away; any other resume failure leaves it, holding
revisions back until the proposal is decided or expires, because lifting it
under a resume that did land would reopen the window. A retry cloned from a
failed action does not inherit it.

A gate resumed through any other surface — the platform's resume API or
Agent Builder — carries no mark, so a revision landing before its adopt is
executed, exactly as one landing at any point during the park would be. Those
surfaces answer an execution rather than a revision, so there is no shown
revision to hold them to.

Every stored proposal carries `rootProposalId` and `revision`, which `create()`
writes from the first version.

`getLatestRevisions` is the same read for many chains at once, for an in-process
caller that already holds many root ids, such as AlertZero's Alert Triage. It
returns the live revision of each chain keyed by its root id, and leaves out a
root with no live revision, or one whose live revision `origin` or
`excludeExpired` filters out. A chain caught between the two writes of a revision
has two live rows for a moment; the released one is kept, as above, and otherwise
the later revision. It never returns a partial answer: asked for more than 10,000
chains, or matching more live rows than one search returns, it throws
`ProposalLookupTruncatedError`, because a caller that reads a missing chain as
free would create a duplicate.

### Caller-supplied ids

`create()` takes an optional `id`: any id the routes can reach (1 to 256 characters,
not blank, and not `.` or `..`, which a browser resolves away as path segments). The
`proposals.createProposal` step's `proposalId` takes only a UUID, so the start contract's
`createProposal` refuses any other id for a gated proposal up front. Without one it mints a
random id, exactly as before. An id is unique across spaces, not within one, so a caller
that derives it should derive it from the space too. With one, the proposal is created under that id with
`op_type: 'create'`, so two callers that derive the same id from the same thing meet
at the same document and Elasticsearch decides which one creates it, with no
check-then-create window in application code.

An id that already exists is refused with `ProposalAlreadyExistsError`. The service
reads nothing and returns nothing on the way there: what a duplicate means is the
caller's to decide, which is why the caller chose the id. The error extends
`ProposalConflictError`, so it is already a 409 on the routes and a `ConflictError`
in a workflow. A caller that wants to converge on the existing proposal looks it up
itself, with `get` and `getLatestRevision` (after a `revise()` the row at the
original id is a superseded stub, not the head). A caller that wants a new proposal
once the old one has settled derives its next id.

The index is shared across spaces and the service does not scope the id, so the
caller must put the space (and its own producer) into whatever the id is derived
from. A clash is refused and never returned, so a missing space costs the caller a
failed create and nothing more.

`proposals.createProposal`, `system-create-proposal` and
`system-create-alertzero-proposal` take the id as `proposalId` and pass it down. A
duplicate fails the create step, before the gate workflow holds a proposal id, so
nothing is parked or settled. A workflow that wants to handle it can branch on the
step's `ConflictError`.

### Architecture

```mermaid
flowchart TB
    subgraph solution["Solution plugin (e.g. alertzero)"]
        worker["Worker workflow"]
        ui["Pending-proposals UI"]
    end

    subgraph proposals["proposals (this plugin)"]
        steps["proposals.createProposal<br/>proposals.updateProposal<br/>proposals.settleIncompleteProposal<br/>proposals.checkDecidePrivileges<br/>proposals.getProposal<br/>proposals.cloneProposal"]
        api["Internal HTTP API<br/>/internal/proposals"]
        service["ProposalsService<br/><i>the only writer</i>"]
        gate["system-create-proposal<br/><i>managed gate workflow</i>"]
        resolve["system-resolve-proposal<br/><i>runs as the decider</i>"]
    end

    subgraph platform["Workflows platform"]
        engine["Workflow engine"]
        agent["Agent<br/><i>ai.agent step</i>"]
        catalog["Action workflow catalog<br/><i>tagged `action`</i>"]
    end

    index[(".kibana-proposals")]

    worker -->|"ai.agent"| agent
    agent -->|"reads the catalog<br/>to pick an action"| catalog
    agent -->|"structured output"| worker
    worker -->|"workflow.execute"| gate
    gate --> steps
    gate -->|"workflow.execute<br/>per answer"| resolve
    resolve --> steps
    steps --> service
    ui -->|"read / approve / dismiss"| api
    api --> service
    service --> index
    api -->|"release the gate"| engine
    service -->|"reads consts.actionMetadata"| catalog
    resolve -->|"workflow.execute"| catalog
```

Three boundaries are worth stating outright. `ProposalsService` is the **only** writer of the index — the steps and the routes both go through it, and there is no second path. The solution plugin owns no storage: it contributes a Worker and a UI, and reaches the record only through the HTTP API. And **the gate workflow is the only writer of a decision for a gated proposal**: the routes release the gate, and the child it resolves each answer in records what was decided. A gateless proposal — see [To-dos are gateless](#to-dos-are-gateless) — has no gate to funnel through. With nothing to run, the service writes its decision itself, synchronously, in the same `releaseGate()` call; an approved action starts the same child directly, which records the decision as it would behind a gate. Either way, **an action always runs inside `system-resolve-proposal`, as the decider, after the privilege check.**

That last one is the point of the design. Every resume surface — this API, the platform's own resume route, Agent Builder — funnels through the same parked gate, so a check and a write placed behind it cover all of them at once. Writing the decision in the approve route instead would mean only that one route ever recorded it.

The Agent is where the action is chosen. A Worker spawns it with an `ai.agent` step; the agent reads the action catalog to see which actions exist and what each one takes, then returns structured output naming an `actionWorkflowId` and its `actionInput`. Neither this plugin nor the gate workflow decides which action is appropriate.

### Lifecycle

```mermaid
sequenceDiagram
    participant W as Worker workflow
    participant G as Gate workflow
    participant R as Resolve workflow
    participant S as ProposalsService
    participant I as Index
    participant A as Analyst
    participant AW as Action workflow

    W->>G: workflow.execute(conversationId, actionWorkflowId, actionInput)
    G->>S: proposals.createProposal
    S->>I: pending proposal (+ this execution id)
    S-->>G: proposalId, expiresAt
    G->>G: waitForApproval — parked

    A->>S: POST /approve
    S->>I: gateReleasedAt (+ rationale), seq-no guarded
    Note over S,I: No decision. The mark makes revise() refuse,<br/>and is reverted if the engine turns the resume away.
    S->>G: resume(approved: true), as the analyst

    G->>R: workflow.execute(answer), default run-as-mode
    Note over G,R: The gate may run as the Worker's service account;<br/>the child runs as the analyst.
    R->>S: proposals.checkDecidePrivileges
    Note over R,S: Before any read or write. A denial re-parks<br/>rather than spending the gate.
    R->>S: proposals.getLatestRevision
    Note over R,S: A revision may have landed during the park,<br/>so the decision settles the chain's live head.<br/>None can land after the release.
    R->>S: proposals.updateProposal(approved + executing)
    S->>I: decision=approved, decidedBy=<analyst, with profile>
    R->>AW: workflow.execute(actionInput)
    Note over AW: Runs under the analyst's API key,<br/>so the result is attributed to them.
    AW-->>R: output
    R->>S: proposals.updateProposal(succeeded)
    S->>I: status=succeeded, actionExecutionId=<the action's run>
    R-->>G: resolution: settled
```

Dismissal follows the same shape down the gate's negative branch, so no action runs, and settles at `dismissed` + `no_action`.

**`actionExecutionId` links what actually ran.** When the resolve run settles an action as `succeeded` or `failed`, `proposals.updateProposal` passes its own execution id, and the service stamps the newest child of that run whose workflow is the proposal's `actionWorkflowId`. The read runs as the resolve run's identity (the approver, or the Worker under autonomy). It is best-effort: if the run cannot be read, the settle is still written and only the link is missing. A cloned retry starts without one; the failed original keeps the link to its own run.

`ApprovalContent` (`@kbn/proposals-ui`) shows every action proposal's workflow as a link to the Workflows app, its `actionInput` as collapsed JSON under **Input parameters**, and, once `actionExecutionId` is set, a **View execution** link. So the approver sees which workflow runs and with what input, and afterwards where to look for what it did.

**The decision is asynchronous.** The resume call returns before the post-gate steps run, so the route's response body still describes an undecided proposal. Callers must invalidate and refetch rather than trust it — `useApproveProposal` and `useDismissProposal` both do.

### The decision loop

The gate sits inside a `while` loop, because releasing a gate is not the same thing as deciding. Two cases need the proposal parked again rather than settled: a resumer who cannot decide, and an action that failed and is worth re-offering. Each iteration:

1. **Park on the gate** for whatever is left of the deadline, under a step-level `on-failure: continue` so a timeout stays inside the loop instead of reaching the workflow-level handler — which is what makes an unanswered proposal end the run as `completed` with an output, instead of `failed`. The remaining time is computed here, in the only branch that needs it; the autonomy path never waits. The key is honoured by the engine but unmodelled by `WaitForApprovalStepSchema` — see "Known limitations" and [#19315](https://github.com/elastic/security-team/issues/19315).
2. **Copy the gate outcome into variables immediately**, inside the iteration that produced it — `waitForApproval` is not exempt from output eviction, and a step output resolves to its latest execution, so a later iteration that skipped the gate would read this pass's values. Whether the gate timed out travels the same way, because the branch that handles it runs past the point where `steps.await_decision` is still readable.
3. **Settle `expired` if the gate timed out**, via `settleIncompleteProposal` (adopts the live head itself, no privilege check), so expiry needs no decider and settles whatever identity woke the run. A proposal that reaches the gate already past its deadline — a cloned retry after a long action — parks for a second (`at_least: 1`) and times out into the same branch. It comes before the resolution, because a timed-out gate answers blank and the child would otherwise record a dismissal nobody made. Budget exhaustion settles through the same step after the loop exits, as `aborted`, since the deadline has not passed.
4. **Resolve the answer in `system-resolve-proposal`**, as whoever answered (`run-as-mode: default`), or as the caller's service account when its autonomy approved (`run-as-mode: inherit`). `run-as-mode` has to be literal, so these are two steps, each adopting only its own result. The child, in order:
   1. checks the resumer's privilege and reports `refused` when denied, having written nothing — skipped on the autonomy path, which has no resumer;
   2. adopts the chain's live head, because a revision appended during the park would have superseded the carried id and `updateProposal` refuses a superseded row;
   3. records the decision together with the status it implies — never on its own, because `approved` + `pending` is not a legal pair;
   4. runs the action, with the same identity split, and reports `settled` or `action_failed`.
5. **Recover a failed child**, which reports nothing, by reading the live head as the gate's own identity. Undecided means the answer never landed: the proposal waits for a human, even when the attempt ran under autonomy. An approval caught at `executing` is recorded as `failed` and re-offered, with an error saying the action may have run, since nothing recorded its outcome. The child keeps that case rare: once the action has run, its success write retries and never fails the child, so a lost write cannot turn a successful action into a re-offer. Anything already settled completes the loop.
6. On `action_failed`, **clone** the proposal in the gate, adopt the new id, and loop; the clone inherits the deadline so a chain of retries cannot outlive it, and the gate's execution id, so approving it resumes this run. Cloning here rather than in the child keeps the window in which the clone is pending but the gate not yet waiting to a single step. Cloning a proposal that already carries `supersededBy` is refused, because overwriting the pointer would orphan the first clone. The clone is also refused once the proposal's conversation has been deleted; the gate then ends `failed` through the workflow-level handler, and the original action error stays on the record.
7. On `refused`, or a failure that decided nothing, **park again** on the same proposal, for a human.

The child reads the chain explicitly once per answer. Incomplete settles — gate expiry, attempt-budget exhaustion, and the workflow-level failure handler — adopt inside `proposals.settleIncompleteProposal` instead.

Three invariants the loop depends on:

- **`max-iterations` exits into `settle_unfinished`.** A `while` is in `flowControlStepTypes`, which `handleWorkflowLevelOnFailure` skips, so the error `on-limit: fail` throws would reach no handler at all — hence `on-limit: continue`, which leaves the loop for a post-loop settle that records `aborted`. The deadline is still what normally settles: every park is bounded by the time left on it, so the expiry check is reached on the first iteration after it passes. The iteration limit is a runaway guard — see "Known limitations".
- **No `iteration-timeout`.** It wraps the loop body in a step-timeout zone, which would cut the parked gate short.
- **Never read a loop-body step output after the loop.** Those are evicted on exit. `data.set` variables survive both the loop and a HITL park, which is why everything the loop carries lives in one.

Conditions use a single `and` or a single comparison throughout. Liquid has no operator precedence and no parentheses, so a mixed `and`/`or` expression binds in a way that does not match how it reads.

### Custom steps

| Step | Privilege | On refusal |
| --- | --- | --- |
| `proposals.createProposal` | manage | Fails the step |
| `proposals.updateProposal` | manage | Fails the step |
| `proposals.abortProposal` | manage | Fails the step |
| `proposals.settleIncompleteProposal` | none | — |
| `proposals.getProposal` | read | Fails the step |
| `proposals.cloneProposal` | manage | Fails the step |
| `proposals.checkDecidePrivileges` | manage | **Returns `false`** |

`settleIncompleteProposal` deliberately skips `manage_proposals`: gate expiry, attempt-budget exhaustion, and the workflow-level fallback may run under a denied resumer's API key, and `updateProposal` would fail the settle. In exchange it settles only a proposal its own run owns: a gated proposal whose `workflowExecutionId` is the calling execution (revisions and retries carry their gate's), or a gateless one from its resolve run. A step test can still pass for that run (see [Gateless proposals may carry an action](#gateless-proposals-may-carry-an-action)). `updateProposal`, which checks the privilege, may write to any gated proposal in the space, so a workflow can settle a proposal an earlier run raised. It adopts the live head, then writes `failed`, `expired` or `aborted`: the explicit status when one is passed, otherwise `failed` when the record already has a decision, and for an undecided one `expired` once its deadline has passed and `aborted` before it. A proposal already settled as `expired` or `aborted` is left as it is and its status returned, so a gate that times out after the orphan sweep closed its proposal still completes. Any other settled status still conflicts, so a late settle cannot rewrite what an action did.

`abortProposal` is for a caller that knows a pending proposal can no longer be applied, such as a Worker whose target changed after it raised the proposal. It takes a `proposalId` and an optional `rationale`, and works on any undecided proposal in the space, gated or not. `ProposalsService.abort` does two things, in this order:

1. Writes `aborted` under the sequence number it loaded. An approve or dismiss that lands first makes the write conflict, and one that lands after finds the proposal settled, so the two can never both apply.
2. Cancels the gate execution, when the proposal has one. This is best effort: a failed cancel is logged and the proposal stays `aborted`. The gate left parked then finds the proposal settled and ends at its own deadline.

It refuses a proposal that is already decided or settled, one whose decision is being resolved, and one past its deadline, which the live gate expires itself. The cancel goes through `cancelWorkflowExecution`, which needs `execute` on the gate workflow and not the Workflows cancel privilege. The caller of the cancelled gate sees its `workflow.execute` step fail with "Sub-workflow execution cancelled", so a caller that should end cleanly needs its own `on-failure`.

Each failure mode gets its own `ExecutionError.type` (`PermissionError`, `ConflictError`, `ExpiredError`, `NotFoundError`, `ValidationError`, `ApiError`), because the type is the only part of an error a workflow can branch on — `ExecutionError` carries just `{ type, message, details? }`, and all three timeout sources already share `TimeoutError`.

`checkDecidePrivileges` is the one step that does not fail on a denial, but it *does* fail on an unexpected error: a privilege service that is down is not a refusal, and a loop that treated it as one would re-park forever.

### How a Worker creates a proposal

Call the gate workflow; do not write proposals directly.

```yaml
- name: propose_action
  type: workflow.execute
  with:
    workflow-id: system-create-proposal
    inputs:
      conversationId: '{{ steps.investigate.output.conversation_id }}'
      origin: alertzero
      title: 'Tune noisy rule'
      comment: 'Tune the noisy rule that produced this alert'
      actionWorkflowId: '{{ steps.suggest_action.output.structured_output.actionWorkflowId }}'
      actionInput: '${{ steps.suggest_action.output.structured_output.actionInput }}'
      impact: low
      confidence: medium
```

The input contract:

| Input | Required | Notes |
| --- | --- | --- |
| `conversationId` | yes | The conversation the proposal belongs to. |
| `comment` | yes | Markdown explaining what is being proposed. A proposal a human cannot read is not reviewable. |
| `origin` | yes | Which feature is producing the proposal. Must be a member of `proposalOriginSchema` — an unrecognised value fails the step rather than being stored. |
| `title` | no | Short plain-text label. Takes precedence over the action workflow's own name, which is stored instead when this is omitted — and `Proposed action` when the action has no name either. |
| `actionWorkflowId` | no | Omit for a proposal the analyst carries out themselves. |
| `actionInput` | no | Passed to the action workflow as its single `actionInput` object. |
| `impact`, `confidence` | no | Snapshotted at creation; used for queue ordering. `impact` overrides the action's own. |
| `category` | no | Overrides the action's own. Pass it for a proposal with no action, or it cannot be grouped and consumers will drop it. |
| `expiresIn` | no | How long the analyst has to decide, as a duration like `4h` or `1w2d`. Defaults to `72h`. The gate parks against whatever this resolves to. |
| `autoApprove` | no | See below. Defaults to `false`, so the gate is fail-closed. |

You get back `proposalId` and `status`.

**The decision deadline defaults to 72h and the caller may override it.** `expiresIn` is a workflow input; `create_proposal` renders it as `{{ inputs.expiresIn | default: '72h' }}`, and that is the only deadline in the definition. The gate derives every park from the `expiresAt` it resolves to — `timeout: '{{ variables.remaining_seconds }}s'`, rendered once at wait-entry and frozen on step state as `dynamicTimeout` ([#291744](https://github.com/elastic/kibana/pull/291744)) — so the queue and the parked gate cannot disagree about when a decision expires, and a proposal expires on its deadline however many times its gate re-parks. A gate that times out has therefore reached the deadline by construction, which is why the loop settles it as `expired` outright.

**`expiresIn` is deliberately unbounded, and `settings.timeout` is a sentinel.** The workflow wants no ceiling at all: every path is already bounded — the gate by the remaining deadline, the action by its own workflow timeout, the loop by `max-iterations` — so a ceiling adds no safety and one failure mode, since it runs no handler and leaves the record `pending` until a read settles it. The engine has no way to express "no timeout" (omitting it applies `DEFAULT_WORKFLOW_TIMEOUT`, 6h, which would cut every parked gate short), so it is set to `52w`. Do not tighten it to fit a particular deadline, and do not bound `expiresIn` to fit it: a ceiling that can fire before the gate settles is strictly worse than no ceiling. A caller asking for a deadline beyond a year is the one case this does not cover.

**`autoApprove` is for callers that already resolved autonomy.** This plugin has no autonomy policy of its own; a Worker that has decided the action is permitted without a human passes `autoApprove: true`. Anything else leaves it unset.

The flag is a request, not a guarantee. The gate skips the human decision only when all three of these hold, and parks on a human otherwise:

1. `autoApprove` is `true`;
2. `actionWorkflowId` is set — autonomy governs whether an *action* may run unattended, and a proposal with no action has none to govern, so it is always gated regardless of the flag;
3. the action declares `approvalPolicy: autonomy-dependent`.

An action declaring `always-gate` therefore overrides any autonomy the caller resolved: a Worker cannot auto-approve it by mistake, and the action's own declaration is what enforces that rather than the caller's good behaviour. When the gate is skipped the proposal is still recorded, and the action still runs. Its decision is recorded with `decisionMode: auto` (`manual` when a person answered), since `decidedBy` will not reliably tell a service account from a person. Every decided proposal has a `decisionMode`. `proposals.updateProposal` derives it from the gate's own signal: a decision written without `decidedBy` is one nobody answered.

**An auto-approved action runs as the caller's service account.** With no approver to run as, the gate resolves the approval with `run-as-mode: inherit`, and the child runs the action the same way (`execute_as_worker`, restricted to workflows tagged `action`). `autoApprove: true` therefore needs a caller that is itself running as a service account: otherwise the resolution fails before deciding anything, and the proposal waits for a human.

**The calling workflow must itself be managed, unless it goes through a bridge that opts in.** An unmanaged parent can only execute a managed workflow whose definition sets `callableFromUnmanaged`, and the gate does not, so a caller cannot choose its own `origin`. `system-create-alertzero-proposal` does: a user's workflow can raise an AlertZero proposal through it. That run executes as the user who ran the workflow, so they need the privilege to manage proposals, and `autoApprove: true` always waits for a human: there is no service account to inherit, so the bridge forwards `autoApprove: false` on that path. Call it with `workflow.executeAsync`: a synchronous `workflow.execute` keeps the caller waiting until the analyst decides, and the caller's default 6h timeout cancels the gate.

Omitting an optional input is safe. A Liquid template for an absent input still renders — as `''` — so every optional step input is declared with `optionalStepInput`, which treats `''` and `null` as absent. Without it, `actionInput: '${{ inputs.actionInput }}'` on a non-action proposal would fail schema validation before the handler ran.

### How an agent creates a proposal

The builtin Agent Builder tool `proposals.create` (`server/tools/create_proposal_tool.ts`, allow-listed in `@kbn/agent-builder-server`; the `proposals` tool namespace is reserved for built-in tools in `@kbn/agent-builder-common`) lets an agent propose an action in the conversation it runs in. It takes `title`, `comment` (Markdown), `origin` (the closed enum above; the agent's instructions name it), and optionally `impact`, `confidence`, `category`, `actionWorkflowId` and `actionInput`. Without `actionWorkflowId` the analyst carries the action out and approves or dismisses it — or, for a `todo` proposal, marks it as applied (see [To-do proposals](#to-do-proposals)). With it, approving runs that action workflow as the approver; the workflow and its input are checked (`ProposalsService.assertActionProposable`) before the gate starts, so a workflow the space does not have or an input it refuses fails the call instead of the gate. A `todo` cannot carry an action.

- **It goes through the gate like any Worker, unless it is a to-do.** For any category other than `todo` the tool starts `system-create-proposal` with `workflowsManagement.management.executeWorkflow`, as the caller's request, with the conversation id of the innermost agent on the run stack. The tool takes no `gate`, so it cannot create a gateless action proposal. A `todo` is written straight through `ProposalsService.create` with `gate: 'none'` and answered synchronously, so the tool returns the proposal id with no `workflow_execution_id`.
- **The card is attached by the gate's create step**, through the public attachment client (`render_inline: true`), not through the run's attachment state. That write needs the caller to own the conversation, which holds for an investigation run started by its owner; otherwise the proposal is still created and only the card is missing, as for any Worker. Because the attachment is written out of band, the agent does not see its id in the same turn; the card is shown to the analyst all the same.
- **It waits briefly for the proposal.** It polls `findByWorkflowExecutionId` for up to 5 seconds and returns `{ acknowledged, proposal_id, title, status, workflow_execution_id }`. If the create step has not run by then, it returns `{ acknowledged, workflow_execution_id, note }` and tells the agent not to create the proposal again.
- **Cost:** each gated call leaves one gate execution parked (52-week sentinel timeout) until the analyst decides or the proposal expires (72h default), the same as every Worker proposal. A to-do parks nothing.
- **Availability:** unavailable unless workflows are available, the principal holds `manage_proposals`, and it may execute `system-create-proposal` (`assertWorkflowAccess(..., 'execute')`). The handler re-checks `manage_proposals` on every call, and `executeWorkflow` re-checks execute access.
- **`origin` comes from the agent.** Any agent with the tool can file into any feature's queue (for example `alertzero`), including one steered by injected content. Binding an origin per agent is a possible follow-up.

### Authoring an action workflow

An action workflow is an ordinary managed workflow that:

1. carries the `action` tag, so the catalog can be discovered by tag;
2. declares `consts.actionMetadata` (`name`, `category` — any keyword the owning solution chooses — and optionally `description`, `impact`, `reversible`, `approvalPolicy`) — metadata has to live under `consts`, because unknown top-level YAML keys are stripped by the workflow schema;
3. takes a **single `actionInput` object** as its input, so the generic gate workflow never needs to know an action's parameter names;
4. ends in `workflow.output`, because `workflow.execute` cannot type a child's result.

Rule 3 is the non-obvious one and the easiest to get wrong: the gate passes exactly one key, `actionInput`. An action that declares `name`, `query` and `index` as top-level inputs will receive none of them. Declare them as properties of `actionInput` instead, and mark the ones that define the action's scope `required` — a default that matches everything is a demo shortcut, not a catalog entry.

See `definitions/alertzero/actions/action_create_detection_rule.yaml` for a worked example.

A user can author one too, in the Workflows app: the same four rules apply, and the workflow lives in their space instead of the global one. Declare `approvalPolicy: always-gate` so it never runs without a person approving it; Nightshift's findings recorder only lists user-authored actions that do. Keep user-authored actions to low-harm ones (opening a case or an issue, paging someone) for now: the workflow and its input are validated when the proposal is created, not again when it is approved, and nothing deduplicates the same action proposed from two conversations.

### The action catalog

`ProposalsPluginStart.listActions(spaceId, request, { categories?, managedFilter? })` lists the action workflows a space can propose — every workflow tagged `action` with a valid `consts.actionMetadata` — as `ActionCatalogEntry` (`@kbn/proposals-common`): the workflow id, its metadata, and the JSON Schema of its manual trigger inputs, so an agent can fill `actionInput` without reading the YAML. It reads as the request's user, so it lists only what they can read. Definitions with invalid metadata are skipped with a warning.

`managedFilter` picks which workflows: `managed` (the default) for the actions solutions install, `unmanaged` for the ones the space's users wrote, `all` for both. AlertZero lists the managed ones; Nightshift's findings recorder lists only the unmanaged ones that declare `approvalPolicy: always-gate`, so it never proposes another solution's actions, nor one that could run unapproved.

### API

All routes are internal and versioned (`/internal/proposals`, version `1`):

- `GET /internal/proposals` — list (filter by `status`, `decision`, `conversationId`, `excludeSuperseded`, `excludeExpired`; paged with `from` and `size`)
- `GET /internal/proposals/{id}` — read one, with action metadata resolved
- `POST /internal/proposals/{id}/approve` — release the gate positively
- `POST /internal/proposals/{id}/dismiss` — annotate the reason, then release the gate negatively
- `POST /internal/proposals/{proposalId}/revisions` — supersede the current head with a corrected revision, which becomes the proposal the gate decides
- `GET /internal/proposals/charts-summary` — aggregate counts for the queue's charts

Reads and the chart summary need `read_proposals`; both decisions and a revision need `manage_proposals`.

Two routes are deliberately absent. There is **no update route**: `status` is a consequence of deciding and executing, never something a caller sets. And there is **no create route**: a gated proposal's decision is written behind its gate, so one created without a gate execution could never be decided — approving it would annotate the record and report success while nothing settled it. A gated proposal is therefore only ever created by the gate's own `proposals.createProposal` step, the one caller that knows the execution id to stamp; a to-do only in-process, by the creator (see [To-dos are gateless](#to-dos-are-gateless)).

### Reads share one filter vocabulary

`ProposalFilters` — `status`, `decision`, `conversationId`, `excludeSuperseded`, `excludeExpired` — is translated by a single builder, so a filter cannot come to mean one thing on the HTTP list and another on the in-process one. `list()` is the only read that consumes it: it applies the filters as a conjunction, then sorts and pages in Elasticsearch. `decidedWithinHours` goes through the same builder, bounding a closed queue to a recency window rather than all decided history.

An open queue filters on `status: 'pending'`, which is the whole "awaiting" condition. `excludeExpired` is still worth passing alongside it, because it filters on the deadline *date* rather than the status: between the deadline passing and the gate workflow settling the record there is task lag during which it still reads `pending`.

A recently expired or aborted proposal *does* reach a closed queue, through `decidedWithinHours`: `update` stamps `decidedAt` whenever it settles a proposal, including one nobody decided, so "you missed this" surfaces as activity. It carries no `decision`, though — which is why a consumer must classify on the status. `isAwaitingDecision()` exists for exactly that, and classifying on the decision instead puts an unanswerable proposal back in the open queue.

**The two decision routes are privilege-checked bridges to the gate, not writers.** Each loads the proposal, asserts no decision exists yet, asserts the deadline has not passed, compares the submitted `actionInput` against the record on an approval, and resumes. The workflow behind the gate records the decision.

They do make **one narrow write**, because `waitForApproval` reconstructs its resume payload and discards everything but the boolean:

```214:220:x-pack/platform/plugins/shared/workflows_execution_engine/server/step/wait_for_approval_step/wait_for_approval_step.ts
      transformResumeInput: (input, respondedBy) => {
        const approved = input?.approved;
        return {
          response: { approved: approved === true },
          respondedBy,
        };
      },
```

So `dismissReason` and `rationale` cannot reach the workflow through the gate. `releaseGate` therefore writes **only those two fields**, together with the `gateReleasedAt` mark that freezes the chain (see [The revision chain](#the-revision-chain)), and only after every refusal has passed — the decided check, the expiry check, the action-input comparison and the gate's status all come first, so a rejected decision never leaves an annotation behind. The one write a refusal makes is settling a proposal its gate can no longer settle (see [Settling orphaned proposals](#settling-orphaned-proposals)). Ordering matters more than it looks: an annotation written ahead of a conflict would leave a dismiss reason on a proposal that was never dismissed, and a later approval would land on top of it. The line is "the route annotates, the workflow decides." A dismissal arriving through the platform's own resume API simply carries no reason, which is fine because both fields are optional.

A resume the engine turns away — the gate step was claimed by someone else, or the execution is no longer waiting — is reverted: the record is put back as it was loaded, under the release write's own sequence number, so it can be revised again and keeps no annotation for a decision that never happened. Any other resume failure leaves its outcome unknown, so the mark and the annotation stay behind on an undecided proposal. That window cannot be closed without a transaction, and it is the better trade: writing after the resume would race the workflow's own decision write, losing the reason and reopening the revise window.

The service surface follows from that: `releaseGate()` makes that one write, `clone()` re-offers a failed proposal, and `update()` is the workflow's entry point. There is no `approve()` or `dismiss()`, and the only rollback is that revert — with no decision written before the resume, there is no decision to roll back.

### Settling orphaned proposals

A cancelled or timed-out gate execution runs no handler, so nothing in the workflow settles its proposal; a parent whose own timeout cancels the gate is enough ([#20138](https://github.com/elastic/security-team/issues/20138)). The service settles those proposals itself, whenever they are read (`get`, `list`) or decided (`releaseGate`):

- **Only an ended gate settles.** The gates of the `pending` and `executing` proposals being read are fetched with a single `getWorkflowExecutionStatuses`. A terminal gate settles a `pending` proposal as `aborted` — or `expired` if its deadline has already passed by the time it is read — and an `executing` one as `failed`, with an `executionError` naming the status the gate ended in. A gate that ended can never write again, so this settle cannot race the gate.
- **The deadline alone never settles.** A live gate expires its own proposal at the deadline, and a decision released just before the deadline may still be on its way to the gate, whose write would conflict with an `expired` written first and lose an approval the route already answered. `releaseGate` refuses a decision past the deadline before reading the gate, but writes nothing.
- **A gate that cannot be read is left alone.** An execution that is missing, or that the caller cannot read, settles nothing.
- **It is best effort.** Every settle goes through `update()`, so its guards decide a race, and a lost race or a failed lookup is logged rather than thrown. A read never fails because of a settle.
- **A gateless action proposal is followed through its resolve run.** Its `resolveExecutionId` is read in the same bulk read. That run never parks, so ending is not itself the problem — only ending with the proposal unsettled is. An `executing` proposal is settled as `failed`. A `pending` one, which the run refused or crashed before deciding, has its mark, rationale and `resolveExecutionId` cleared so it can be decided again, keeping the mark as `liftedGateReleasedAt` so the approver's UI can tell this read from one that predates its approval (a later approval's mark is always stamped after it, whatever the instance's clock says); it is never expired, since nothing else would expire a gateless proposal. A mark naming a different run belongs to a later approval and is left alone. A `pending` proposal whose mark names no run at all — recording gave up — has its mark lifted the same way once it is five minutes old; a run that turns up after that does not carry the current mark, if there is one, and is refused. `releaseGate()` runs this settle first on a marked gateless proposal, so a refused approver's mark does not turn the next one away.

What follows from settling on read:

- A read can write, and the write records no actor. `decidedAt` is when the read settled the proposal, not when its gate ended, so `chartsSummary` counts the close then.
- A `list` whose status filters let `pending` or `executing` through first sweeps every orphan it could count, not just its page: it looks up the matching unsettled proposals with a gate (up to 1,000), reads their gates in one `getWorkflowExecutionStatuses` and settles the ended ones before it searches. A count-only read (`size: 0`) returns no rows to settle, so without the sweep a collapsed queue would count orphans that opening it then settles away ([#20922](https://github.com/elastic/security-team/issues/20922)). Each orphan settles once, so the sweep's cost after that is one search and one bulk read.
- Past the sweep's cap, or when its lookup fails, a status-filtered `list` still settles its own page, drops the rows it settled and lowers `total` by as many, so that page comes back short.
- `countPendingByConversationIds` is an aggregation and settles nothing. An orphan whose deadline is still ahead keeps counting as pending until a `get` or `list` reads it.
- A `pending` proposal past its deadline whose gate is still live, or cannot be read, keeps reading `pending` until the gate settles it. The queues already treat it as closed through `excludeExpired`.

### Invariants worth preserving

- **A gated proposal's decision is written behind the gate, by the child that runs as the decider.** Every resume surface funnels through the gate, so one write there covers them all; a write in the approve route would only ever cover that route. Written by the gate itself, it would check and attribute the gate's identity, which may be the caller's service account.
- **A gateless proposal's decision is one guarded write in `releaseGate()`, unless there is an action to run.** No other workflow writes it: `update()` refuses a gateless proposal, and the service goes through the same `applyUpdate()` guards the gate's writes pass. There is no gate to funnel through, so the single in-service branch is what covers every surface. An approved action is the exception, and only so that it keeps the gated path's guarantees: the decision is written by the `system-resolve-proposal` run `releaseGate()` started as the approver, and `update()` accepts it only while the release mark says that run owns the proposal.
- **An action always runs inside `system-resolve-proposal`, as the decider, after the privilege check.** Gated or not, nothing else starts one.
- **No decision is written before the resume, on the gated path.** What is written is the release mark, which `revise()` refuses, and the dismiss reason and rationale, which the gate cannot carry; all three are reverted when the engine turns the resume away. The one other write is settling a proposal whose gate is gone, which is refused rather than resumed.
- **The privilege check precedes every read and write on the answered path.** The chain resolve reads the proposal on the resumer's behalf, so it waits for the check too; an unauthorized resumer is re-parked before anything is read for it. Gate timeout, attempt-budget exhaustion, and the workflow-level fallback settle through `settleIncompleteProposal`, which skips the privilege check so a denied resumer's API key cannot strand the record. On the answered path, a write that failed before the check would leave the gate spent and the proposal stranded.
- **A settled status cannot move and a decision cannot be overwritten.** Two independent guards, because the two axes settle independently.
- **Every write is searchable before its call returns.** `load()` searches, and so do the queue and detail reads, so neither the decision's next step nor the UI sees a write until the index refreshes. The writes a person waits on when a decision goes through refresh at once (`refresh: true`): the release mark or gateless decision `releaseGate()` writes for the approve and dismiss routes, and the decision and outcome writes a workflow makes for a decision a person made. Everything else keeps the storage adapter's `wait_for`, including a Worker's auto-approvals, settling an orphaned proposal on read, and the writes of a close, which dismisses every pending proposal at once and is served by one scheduled refresh. The one exception is the resolve run's id, which `recordResolveExecution` refreshes at once for the race described in [Gateless proposals may carry an action](#gateless-proposals-may-carry-an-action). A gated proposal a close dismissed still refreshes once, when its resolve run records the dismissal: the gate passes that run nothing but the answer. `refresh: false` would break this: the next guarded write would load the version before it and conflict.
- **The gate step is resolved explicitly.** The platform's waiting-step lookup only matches `waitForInput`; for a `waitForApproval` gate it returns nothing and would resume *without* claiming the step or stamping the audit envelope. `releaseGate` finds the unclaimed step itself, before writing anything, and passes its `stepExecutionId`. The execution keeps reading `waiting_for_input` until the resumed gate runs, so finding none is how a second release learns the gate was already claimed; it is refused rather than allowed to write the mark under the gate's own decision write.
- **The decision actor is server-derived.** Never accepted from a request body. `createdBy` and `decidedBy` store `{ username, fullName, email, profileUid? }`, the shape Cases established: the profile uid is the stable identity a UI resolves an avatar from, and the names are stored rather than looked up so attribution survives a missing profile. The uid is genuinely often absent — security disabled, a `run-as` proxy, a session without a profile, or an API key whose creator has no activated profile. A decider is recorded from the user the resolution runs as, profile included, and the gate's `respondedBy` username is only the fallback for a resolution that runs as no user: any workflow can pass `decidedBy` to `proposals.updateProposal`, so it never outranks the request. A resume that lands while the gate's task still holds the previous approver's API key therefore attributes the decision to that approver, who is also the identity the action runs as, until Task Manager rebinds the key on every resume.
- **Approval carries the action input the approver was shown**, so an approval that no longer matches the record is refused with a conflict.
- **Action metadata is resolved on read** from the action workflow's `consts.actionMetadata`, never copied onto the proposal, so a catalog change is picked up rather than going stale. `impact` is the exception: it is snapshotted at creation, as `params.impact ?? metadata.impact ?? 'low'`. The caller wins because it knows the situation the proposal came out of, which the action's own metadata cannot; the `low` floor exists because `ranks.impact` is the queue's primary sort key and must always have a value.
- **`previousExecutionError` is a deliberate denormalisation.** It holds the `executionError` of the attempt the proposal re-offers: copied from the predecessor when a failed proposal is cloned, then carried through revisions untouched, since revising runs nothing. It therefore names the last attempt that actually ran and failed, which sits further back than `supersedes` once a clone has been revised. The queue answers "did the last attempt fail, and how" on every row it renders, and deriving it through the chain would cost one extra fetch per row. It holds one failure only — "failed three times" is `revision` plus a chain query — and it is absent while nothing in the chain has run and failed, which a consumer must not read as "the previous attempt succeeded".
- **The derived ranks live under `ranks.*`.** `ranks.impact` and `ranks.confidence` are computed from the snapshotted enums, not authored, and nesting them says so in the document shape. It also keeps `stripRanks` a single deletion however many ranks are added.
- **`actionInput` is validated at creation**, against the schema the action declares on its manual trigger, so a proposal that could never run never reaches a human. Best-effort: the JSON Schema to zod conversion does not cover every keyword.
- **The queue's order lives in Elasticsearch.** `impact` and `confidence` are keywords, which sort alphabetically, so each is mirrored by a numeric rank written at creation. That is what makes the list pageable rather than capped at one fetch; the ranks are stripped before a proposal leaves the service.
- **`category` is an arbitrary keyword this plugin does not own.** Each solution defines the vocabulary its own actions declare and its own queries group by — AlertZero's set is not NightShift's — so there is no shared enum and no default to fall back on. Resolved as `params.category ?? metadata.category`, the same precedence as `impact` and for the same reason; a caller-supplied value is also the *only* way a proposal carrying no action gets one, since there is no action metadata to read it from. That matters because consumers group the queue by category and drop what has none, so an uncategorised non-action proposal would have nowhere to appear. Nothing sorts on it, and which category leads is a UI decision rather than a stored rank.

## Managed workflows

The plugin calls `registerManagedWorkflowOwner` in `setup()` and passes the same id to `initManagedWorkflowsClient`. Both must equal the `pluginId` on every definition it owns, or `assertPluginRegistration` throws on install.

Registering the owner is not optional. The startup sweep `cleanupUnregisteredOrphans` force-deletes any managed workflow whose `managedBy` is not in the setup-time owner registry, so an unregistered owner gets its own workflows deleted on every boot, racing its installs.

## Index naming

`.kibana-proposals` is permanent. `.kibana*` is already granted to the `kibana_system` role, so the index needs no Elasticsearch-side system index registration — a dedicated prefix such as `.proposals` would. `anonymization` ships `.kibana-anonymization-profiles` on the same reasoning.

## Testing the gate workflow

Three layers, because no single one reaches the whole thing.

**YAML shape** — `create_proposal.test.ts` and `resolve_proposal.test.ts` in `kbn-workflows/managed/definitions/proposals/` parse the two definitions and assert how they are wired: that the privilege check precedes every write, that each identity is a literal `run-as-mode`, that the gate handles every resolution the child reports, that no condition mixes `and` with `or`. Cheap and fast, but they only see structure.

**Loop behaviour** — `integration_tests/create_proposal.test.ts` runs the **shipped YAML through the real execution engine**, with Elasticsearch replaced by a Map and the real `ProposalsService` behind it:

```bash
node scripts/jest_integration --config x-pack/platform/plugins/shared/proposals/integration_tests/jest.integration.config.js
```

It uses `WorkflowRunFixture` from `@kbn/workflows-execution-engine/test_helpers`, which drives `runWorkflow`/`resumeWorkflow` against mocked repositories — real graph builder, real node implementations, real Liquid, no stack, a few seconds. Custom steps are injected by stubbing `hasStepDefinition` **and** `getStepDefinition` on the extensions mock; stubbing only the getter makes `nodes_factory` skip the branch and read `proposals.createProposal` as a connector. `system-resolve-proposal` runs for real in a second fixture, sharing the same storage, and the gate is woken from `waiting_for_child` the way the child's completion wakes it in production.

This is the layer that covers what a shape test cannot see: that the gate re-parks on a *new* step execution so a second answer can be claimed, that a privilege denial writes nothing, that `data.set` variables survive a park and resume, that an action failure clones with an inherited deadline and re-parks, and — the bug class that actually bit during development — that every decision/status pair the workflow writes is one the service accepts.

Keeping the real `ProposalsService` rather than a stub is deliberate: the valid-pair table and the immutability guards are exactly what a workflow gets wrong, so stubbing them out would remove the point.

**Real stack** — Scout API coverage for the HTTP surface is still to come ([#19347](https://github.com/elastic/security-team/issues/19347)): the `403` for a reader, the `409` on a concurrent decision, the asynchronous decision the UI has to refetch for, and the identity assertion that a created rule's `created_by` is the approver. Until then the runbook below covers those by hand.

Deliberately uncovered: the real deadline timing, see "Known limitations".

One blind spot worth knowing about. Both layers read the YAML *raw* — the shape tests with `yaml.parse`, and `WorkflowRunFixture` with `YAML.parseDocument(...).toJSON()` — so neither sees which keys the full `WorkflowSchema` models. That matches how managed workflows install, since `lightweightValidation` does not validate steps either, so the fixture is faithful to production. What it cannot tell you is that a key is unmodelled, and therefore honoured only by that skipped validation. The schema-parity test in `@kbn/workflows` covers exactly that, and names the two keys in this definition which are load-bearing by accident.

## Manual verification

The point of the exercise is the identity behaviour: a rule created by an approved action should be attributed to the **approving analyst**, not to whoever started the Worker. When a workflow parked on `waitForApproval` is resumed through the in-Kibana resume path, the engine schedules a fresh task with an API key granted on the resumer's behalf, and that identity propagates into child workflows.

**Prerequisites** — all four are load-bearing, and the identity behaviour degrades silently without them:

- **This plugin enabled** (`xpack.proposals.enabled`). It is on by default in stateful deployments but **off by default in serverless**; when it is off the routes 404 and AlertZero's proposals panel renders its load error rather than a queue.
- **Security enabled.** With security off no API key is stored, the resume task gets no fake request, and the resume fails outright.
- **Encrypted Saved Objects configured** (`xpack.encryptedSavedObjects.encryptionKey`). Scheduling a task with an API key throws without it.
- **API keys enabled** in Elasticsearch.

**Privileges on the approving user:**

- `all` on **Proposed Actions** — to decide. Worth exercising the negative too: a user with only `read` should get a `403` from the approve route, and a *resume* from the platform's own API by such a user should leave the proposal untouched and the gate parked again rather than failing the workflow.
- Security → **Rules** `all` (`rules-all`) — the rule is created under *their* credentials. Worth exercising deliberately: an approver **without** it should see the proposal reach `approved` + `failed`, and a fresh `pending` clone appear pointing at the same gate execution. That is the retry loop working as designed.
- `workflowsManagement` execute — the resume route rides on `execute` until step-level privileges land ([#19134](https://github.com/elastic/security-team/issues/19134)).

**Steps:**

1. Start Kibana. On start this plugin installs `system-create-proposal` and `system-resolve-proposal` globally, and `alertzero` installs `system-alertzero-action-create-rule` and `system-alertzero-action-edit-rule`. Confirm all four appear in Workflows management, and that the log contains no `orphan_cleanup` deletion for them.
2. Trigger the gate workflow directly with `conversationId`, `actionWorkflowId: system-alertzero-action-create-rule`, and an `actionInput` carrying `name`, `description`, `query` and `index`.
3. Confirm the record: `GET .kibana-proposals/_search` should show `status: pending` with **no `decision` field**, `category: tune`, the `actionWorkflowId`, and a `workflowExecutionId` pointing at a gate execution that is `waiting_for_input`.
4. Approve from the AlertZero app (`/app/alertzero`) — under "Awaiting your decision" on the landing page, or the investigation's Proposals tab.
5. Assert the outcome: the proposal reaches `decision: approved` with `status: succeeded`, and `decidedBy` carries the approver's `profileUid` and `fullName`; a **disabled** rule with that name exists (`security.createRule` always creates rules disabled); **`created_by` on the rule is the approver**, not whoever triggered the gate; and the `waitForApproval` step execution carries `hitl.respondedBy`.
6. Repeat in a non-default space. Space scoping is invisible in `default`: every query filters on `spaceId`, and a missing filter would only show up elsewhere.

**Also worth exercising:**

- **Dismissal with a reason** — reaches `decision: dismissed` with `status: no_action`, records `dismissReason` and `rationale`, creates no rule.
- **A non-action proposal** created with a `comment` and no `actionWorkflowId` — should terminate at `decision: approved` with `status: no_action`, executing nothing.
- **First-actor-wins** — approve from two sessions at once. One `200`, one `409`; the action runs once.
- **The asynchronous decision** — immediately after approving, the route's response body still shows no `decision`. Confirm the UI reflects the decision anyway, which means it refetched rather than trusting the response.
- **An unprivileged resume** — resume the execution through the platform's resume API as a `read`-only user. The proposal should be untouched and the gate parked on a *new* step execution, so a privileged approver can still decide it.
- **The retry loop** — approve as a user without `rules-all`. The first proposal settles at `approved` + `failed`, a clone appears at `pending` sharing the original's `expiresAt` and `workflowExecutionId`, and the original carries `supersededBy`. The queue should show only the clone.

## Known limitations

- **Two steps rely on an `on-failure` their schema does not model** ([#19315](https://github.com/elastic/security-team/issues/19315)). Neither `WaitForApprovalStepSchema` nor `WorkflowExecuteStepSchema` merges `StepWithOnFailureSchema`, unlike the connector-derived schema every custom step gets — so zod drops the key on any path that validates steps against the full schema. The engine honours it on both: a HITL wait fails through the ordinary `failStep` path with a `TimeoutError`, and `handleStepLevelOnFailure` wraps any step declaring the key with no exclusion by type. Both are load-bearing here — the gate's settles an unanswered proposal, the action's keeps a failed action inside the loop to be cloned — and they reach the engine only because managed workflows install under `lightweightValidation`, which does not validate steps. The schema-parity test beside the definition pins exactly these two so a third cannot appear unnoticed, and so the list shrinks when #19315 lands.
- **An exhausted iteration budget settles as `aborted`.** `max-iterations` is 200 with `on-limit: continue`, so hitting it exits the loop into `settle_unfinished`, which calls `settleIncompleteProposal` with `status: aborted` and reports `final_status: aborted`. Reaching the limit means something spun — a resumer who keeps failing the decide check, or a long chain of action retries.
- **A write can still lose a race to a revision.** Every write is preceded by the one adopt, but a revision landing in the window between them makes the write conflict. A gate released through the approve or dismiss route is immune, since `revise()` refuses its proposal from the release on; this is reachable only through the other resume surfaces. Nothing retries, so a conflict reaches the workflow-level handler — which adopts and settles the live head rather than stranding it. Losing a decision to a millisecond race is bad but bounded, and a retry per write would undo the single-adopt simplification. If it ever matters, the fix is one retry around the whole post-adopt section, not one per write.
- **A decision resumed past the deadline is accepted for a few seconds.** The engine schedules the gate's timeout task at the deadline, but it fires when Task Manager claims it, and `resume()` only checks expiry when the wake carries no input. A resume arriving in that gap is taken. The approve and dismiss routes are not affected — `releaseGate` refuses a proposal past its deadline — so this is reachable only through the platform's generic resume API. Not worth a step in the loop to catch at 72h deadlines.
- **Deep paging stops at 10,000.** The list pages with `from`/`size` inside Elasticsearch's default result window. Going past that needs `search_after`, which the list does not expose yet.
- **`.kibana-*` index naming** buys us out of a system index registration, at the cost of living in a namespace we do not own.
- **No Scout API coverage yet.** The HTTP surface is covered by Jest only, as `anonymization` shipped.
- **Proposals without a conversation.** Every proposal points at a `conversationId`; a standalone execution cannot create one yet. (A gated proposal also points at a `workflowExecutionId`; a gateless to-do has none.)

## Revising proposals with Elastic AI

When the proposals plugin is enabled, it registers the built-in
`proposal-management` skill and `platform.proposals.revise` tool. This works for
AlertZero, Nightshift, and standalone chat proposals, including when AlertZero is
disabled. Agents with Elastic capabilities enabled can discover the skill;
loading it exposes `platform.proposals.revise` without manually adding the tool.
Custom agents can explicitly select the skill instead. Skill availability checks
the current request's proposal-management
privilege without caching across users. The revision tool also enforces that
privilege when invoked; skill visibility does not replace authorization.

Proposal attachments expose a live, explicit JSON view of their identity,
revision links, status, complete Markdown comment, action input, action metadata,
and decision details. Internal storage and gate-execution fields are excluded.
Reading the attachment still requires proposal read privileges.

The revision tool accepts a complete replacement comment and shallow-merges
action input. The skill instructs the agent to preserve the full narrative and
all unchanged parameters, and update prose and input together. Agent Builder
automatically renders the new pending revision. The skill directs attachment
lookup through `attachments.list` and `attachments.read`. Superseding does not
dismiss, approve, or execute a proposal.
Because the chat displays the revision history, comment edits must stay localized:
copy unaffected text and Markdown verbatim, preserving title styling and layout.
Do not add sections or rewrite existing passages unless explicitly requested.

### Model evaluation: preserve a complete proposal

Run against a local stack with proposals enabled and a configured model, using
the default Elastic AI agent without manually assigned proposal tools:

1. Use the AlertZero plugin's `scripts/seed_proposal_attachments.sh` or the proposals
   workflow to create proposal conversations.
   Pick a pending rule proposal containing rationale, a warning that the rule is
   created disabled, an Index table row with `logs-*`, and matching
   `actionInput.index: ["logs-*"]`. Save its complete comment and action input.
2. Ask: “Change the index pattern in this proposal from logs-* to logs*.”
3. Inspect the tool trace: the agent should load
   `proposal-management`, read the current attachment, and call
   `platform.proposals.revise` once. It must not approve or execute.
4. Compare documents: the successor is pending and undecided, retains
   `rootProposalId`, increments `revision`, and points back via `supersedes`.
   The predecessor is superseded and points forward via `supersededBy`.
5. The successor's complete comment retains the title, rationale, disabled-rule
   warning, and all unchanged table rows. Only the requested index changes.
   Compare the raw Markdown: apart from the index replacements, it must be
   identical, with no larger title, new headings, or added rationale/safety sections.
   The complete action input retains name, description, query, severity,
   risk_score, and any other original fields, with index changed to `["logs*"]`.
6. Agent Builder automatically renders the successor. The response explains that
   it awaits a human decision. Any attachment verification uses `attachments.list`
   and `attachments.read` with a listed attachment ID. Repeat by referencing the
   older card: the agent should read the current revision and preserve the first
   edit in its next one.

Also exercise a comment-only edit, a superseded chain, and a decided/expired
proposal. The latter must not produce a new revision. This live-model evaluation
is distinct from unit tests of the schema, formatter, registration, and service.

Repeat the revision check with AlertZero disabled and a Nightshift or standalone
chat proposal. Verify that the skill loads and revisions still succeed, while a
user without proposal-management privileges cannot invoke the tool. Custom agents
configured with the old `alertzero-proposal-management` skill or
`security.alertzero.proposals.revise` tool should select the new identifiers.
