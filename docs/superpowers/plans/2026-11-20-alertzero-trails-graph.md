# AlertZero Trails Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let SOC analysts browse AlertZero alert-triage trails (24h / 7d / 30d), open one in a flyout and read the chain from detection to outcome as a graph, or open it from an alert.

**Architecture:** A new generic canvas package (`@kbn/alertzero-graph`) renders pluggable nodes. A typed trail model lives in `@kbn/alertzero-common`. In the `alertzero` plugin, pure builders turn records (batch run, classification step output, alert tags, Investigations, proposals, review runs) into the model; thin readers fetch them; four internal routes expose list, summary, trail-by-batch and trail-by-alert. A Trails page (panel, list, flyout) renders the model.

**Tech Stack:** TypeScript, React, `@xyflow/react`, `@dagrejs/dagre`, EUI + Emotion, `@kbn/react-query`, `@kbn/config-schema`, Jest.

**Spec:** `docs/superpowers/specs/2026-11-20-alertzero-alert-chain-graph-design.md` (read it first; it is the domain rulebook for this change).

## Context

Context files (read first; they are the domain rules for this change):
- `docs/superpowers/specs/2026-11-20-alertzero-alert-chain-graph-design.md`

Rules from it that this plan turns into steps: the trail topology and node/link names (Task 2, 4); grouping key = (verdict, decision, Investigation, proposal) (Task 3); a joined alert never takes its batch from the owner's Investigation (Task 6); `unavailable` instead of guessing (Tasks 4, 6); the cloud graph is not touched (Task 1).

## Changes from the approved design (found while verifying code; confirm at plan approval)

1. **Entry point from existing screens.** The AlertZero queue lists *proposals*, not alerts, and an Investigation's alert list is rendered by the platform `agentic_investigations` plugin (other owner, other group). So the "View alert trail" link goes on each **proposal card in the AlertZero queue** (it opens the trail of the proposal's first alert, from `actionInput.alertIds`), plus the direct `?alert=<id>` URL. An Investigation-flyout link is out of scope.
2. **Verdict details come from the batch run's `classify_alerts` step output, not the verdict note.** Nothing in `alertzero` reads alert notes and it may not import `security_solution`. The step output (`verdicts[]` with `alert_id`, `classification`, `confidence_score`, `rationale`, `contributing_factors`, plus `missing_alert_ids`) covers every alert of a batch in one read and cannot be deleted by a user.
3. **Alert to batch** is found by a bounded, exact scan: batch runs started after the alert's `@timestamp`, matched by alert id in their `classify_alerts` output. No time-proximity guessing.
4. **Listing batch runs in a range is feasible**: `searchExecutionsView` supports `startedAfter` and a `workflowId` filter. The AlertZero wrapper `WatchWorkflowsManagementClient` does not expose it yet (Task 5).

## Global Constraints

- Node from `.nvmrc` (24.22.3) via nvm. Every Jest run is `node scripts/jest <one file or dir>` (one path per call). `node scripts/eslint <explicit files>`. Type check one project per call: `node scripts/type_check --project <tsconfig.json>`.
- **No `git commit`, `git add`, or push** (agent-flow rule). Leave changes in the working tree.
- New filenames `snake_case`; `import type` for types; no `any`; no `@ts-ignore`, `@ts-expect-error`, `eslint-disable`; prefer const arrow functions, explicit exports, destructuring.
- Do not touch `@kbn/cloud-security-posture-graph` or its consumers. `alertzero` and the new package must not import from `security_solution`.
- Internal routes: `router.versioned`, `access: INTERNAL_API_ACCESS`, version `API_VERSIONS.internal.v1`, wrapped in `withAlertZeroEnabled`, `security.authz.requiredPrivileges: [ALERTZERO_API_PRIVILEGE_READ]`, plus `ApiPrivileges.read('proposals')` on any route that reads the proposals service (pattern: `server/routes/proposals/get_closed_proposals.ts:25-30`). All request strings bounded (`boundedString({ maxLength })` or a semantic helper from `@kbn/config-schema`).
- UI strings through `@kbn/i18n`, ids prefixed `xpack.alertzero.trails.`. Style with Emotion and EUI tokens; no internal EUI class names, no `!important`.
- Workflow ids: batch `system-security-floor-alert-triage-batch`, review `system-security-floor-alert-triage-review`; classification step id `classify_alerts`. Alert tags/fields: `kibana.alert.workflow_tags`, `kibana.alert.workflow_status`, `kibana.alert.rule.name`, `kibana.alert.severity`, `@timestamp`; alerts index `.alerts-security.alerts-<spaceId>`. Workflow YAMLs: `src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero/floor_alert_triage_batch.yaml` and `floor_alert_triage_review.yaml` (the review creates the proposal in step `create_fp_proposal`).
- Questions: if a requirement is ambiguous, the plan does not cover a case you hit, or you are blocked, stop and report the question with the options you see instead of guessing.

## Review Focus

Each line has its test in the named task.

1. An alert tagged `az:proposal:<id>` whose proposal record does not exist yet shows `pending_creation`, not `unavailable` (Task 4).
2. A **joined** alert: the trail never names the owner's batch as the alert's own (Task 6).
3. The alert is in no batch run that can be found (older than retention, or never triaged): a typed `unavailable` result with a reason, never a guessed batch (Task 6).
4. Re-triage: several `az:proposal` / `az:triage_investigation` tags or several batch runs containing the alert give the latest chain and `earlierAttempts`, never a silent pick (Tasks 4, 6).
5. A forbidden or missing hop (execution returns null, conversation read throws, proposal lookup truncated) becomes an `unavailable` node and the rest of the trail still renders; a 30d range with no runs shows an empty state, and a page beyond `total` returns an empty page (Tasks 6, 7, 9).

## UI acceptance criteria (the user decides what passes; confirm or edit)

1. **Trails page:** a 24h / 7d / 30d selector (default 24h, kept in the URL) and five outcome tiles (true positive, false positive, inconclusive, failed, pending proposals).
2. **List:** batch runs newest first with rule, start time, alert count, verdict counts, status. An empty range shows an empty state, not an error.
3. **Flyout:** selecting a row opens a flyout whose network call `GET /internal/alertzero/trails/batch/<id>` returns `nodes` and `edges`, and the graph reads alerts → batch → verdict groups → decisions → Investigation → proposal → review → outcome.
4. **Group card:** shows the count and an expandable alert list; a below-floor group states the compared confidence and floor.
5. **Alert entry:** `/trails?alert=<alertId>` opens the flyout with that alert's group highlighted; a hop that cannot be read renders as "unavailable" with a reason.
6. **Proposal card link:** a proposal in the AlertZero queue has a "View trail" link that opens that trail.

## File structure

- `x-pack/solutions/security/packages/kbn-alertzero-graph/` (new package, Task 1)
- `x-pack/solutions/security/packages/kbn-alertzero-common/trails/` (`trail_types.ts`, `trail_constants.ts`) + exports from `index.ts` (Task 2)
- `x-pack/solutions/security/plugins/alertzero/server/trails/` — `group_alerts.ts`, `build_trail.ts`, `outcome.ts`, `readers/` (`alerts_reader.ts`, `proposals_reader.ts`, `conversations_reader.ts`, `executions_reader.ts`), `resolve_trail.ts`, `find_batch_for_alert.ts`, `list_trails.ts`, `trail_summary.ts`, `__fixtures__/` (Tasks 3-7)
- `x-pack/solutions/security/plugins/alertzero/server/routes/trails/` + `register_routes.ts` edit (Task 8)
- `x-pack/solutions/security/plugins/alertzero/public/pages/trails/` — `trails_page.tsx`, `trail_range_panel.tsx`, `trail_list.tsx`, `trail_flyout.tsx`, `trail_url_state.ts`, `graph/` (view model, node cards, `trail_graph.tsx`), `translations.ts`; `public/hooks/use_trails_api.ts` (Tasks 9-11)
- Navigation wiring files (Task 9): `src/platform/packages/shared/deeplinks/security/deep_links.ts`, `alertzero/public/deep_links.ts` (+ `.test.ts`), `x-pack/solutions/security/packages/navigation/src/navigation_tree/alertzero_navigation_tree.ts`, and the two `navigation_tree.test.ts` under `security_solution_ess` and `security_solution_serverless`.

---

### Task 1: `@kbn/alertzero-graph` package

**Files:**
- Create: `x-pack/solutions/security/packages/kbn-alertzero-graph/` with `kibana.jsonc` (`shared-browser`, id `@kbn/alertzero-graph`, group `security`, visibility `private`, owner `@elastic/contextual-security-apps`), `package.json`, `tsconfig.json`, `jest.config.js`, `moon.yml`, `index.ts`, `README.md`, `src/graph_canvas.tsx`, `src/layout_graph.ts`, `src/default_edge.tsx`, `src/edge_markers.tsx`, `src/controls.tsx`, `src/minimap.tsx`, `src/types.ts`, and tests beside them.
- Reference (read, do not change): `x-pack/solutions/security/packages/kbn-cloud-security-posture/graph/src/components/{graph/graph.tsx,graph/layout_graph.ts,edge/*,controls/*,minimap/*}` and that package's `kibana.jsonc`, `moon.yml`, `jest.config.js`, `tsconfig.json`.

**Interfaces:**
- Produces (`index.ts`): `GraphCanvas`, `GraphCanvasProps`, `layoutGraph`, `CanvasNode`, `CanvasEdge`, `CanvasEdgeState`.
  - `type CanvasNode<T extends Record<string, unknown> = Record<string, unknown>> = { id: string; type: string; data: T }`
  - `type CanvasEdgeState = 'completed' | 'pending' | 'skipped'`
  - `type CanvasEdge = { id: string; source: string; target: string; label?: string; state?: CanvasEdgeState }`
  - `layoutGraph = <T extends Record<string, unknown>>(nodes: CanvasNode<T>[], edges: CanvasEdge[], options: { getNodeSize: (node: CanvasNode<T>) => { width: number; height: number }; direction?: 'LR' | 'TB' }) => Array<CanvasNode<T> & { position: { x: number; y: number } }>`
  - `GraphCanvasProps = { nodes: CanvasNode[]; edges: CanvasEdge[]; nodeTypes: Record<string, React.ComponentType<any>>; getNodeSize: ...; direction?: 'LR' | 'TB'; interactive?: boolean; isLocked?: boolean; showMinimap?: boolean; highlightedNodeIds?: string[]; children?: React.ReactNode; 'data-test-subj'?: string }`. (`React.ComponentType<NodeProps>` from `@xyflow/react` is the right node component type; use it instead of `any`.)

- [ ] **Step 1: Scaffold.** Run `node scripts/generate.js package --help`, then generate a `shared-browser` package under `x-pack/solutions/security/packages/` with the id and owner above. Keep what the generator makes; add the dependencies the reference package uses (`@xyflow/react`, `@dagrejs/dagre`, `@kbn/i18n`) the same way it declares them. Run `node scripts/kbn bootstrap` if the generator tells you to.
- [ ] **Step 2: Failing layout test** `src/layout_graph.test.ts`:
  - `'places a chain left to right with increasing x'`: nodes `a→b→c`, `getNodeSize` returns 100x40; assert `x(a) < x(b) < x(c)`.
  - `'uses the injected size so a taller node gets more vertical room'`: two siblings after one parent, one 200 high; assert their `y` centers are at least `(200+40)/2` apart.
  - `'returns every input node exactly once'`.
- [ ] **Step 3: Run** `node scripts/jest x-pack/solutions/security/packages/kbn-alertzero-graph/src/layout_graph.test.ts` — expect FAIL (module missing).
- [ ] **Step 4: Implement `layoutGraph`** with dagre (`rankdir` from `direction`, default `LR`; ranksep/nodesep from a 8px grid constant), using `getNodeSize` for each node. Do not import entity or stack-node helpers.
- [ ] **Step 5: Failing component tests** `src/graph_canvas.test.tsx` (ReactFlow needs a sized container; copy the sizing mock the cloud graph tests use):
  - `'renders each node with the component registered for its type'` (two types, assert both test ids present).
  - `'renders a dashed edge for state skipped and a solid one for completed'` (assert a data attribute or class token on the edge, set by `default_edge.tsx`, e.g. `data-edge-state`).
  - `'marks highlightedNodeIds'` (assert `data-highlighted="true"` on a wrapper the canvas puts around the node).
- [ ] **Step 6: Implement** `GraphCanvas` (ReactFlow wrapper, fit view on mount and when node ids change, `interactive` / `isLocked` props as in the cloud `Graph`, optional minimap and controls), `default_edge.tsx` (arrow marker, label, state style via Emotion), copying generic code from the reference files and dropping everything entity or event specific. Export per Interfaces. README: purpose, props, and a note that the cloud graph is not migrated yet.
- [ ] **Step 7: Run** the two test files (one `node scripts/jest` call each), then `node scripts/type_check --project x-pack/solutions/security/packages/kbn-alertzero-graph/tsconfig.json` and `node scripts/eslint` on the new files. Expect PASS. Run `git diff --stat -- x-pack/solutions/security/packages/kbn-cloud-security-posture` and expect no output.

---

### Task 2: Trail model and URL constants (`@kbn/alertzero-common`)

**Files:**
- Create: `x-pack/solutions/security/packages/kbn-alertzero-common/trails/trail_types.ts`, `trails/trail_constants.ts`, `trails/trail_types.test.ts`
- Modify: `x-pack/solutions/security/packages/kbn-alertzero-common/index.ts` (export the new symbols), `constants.ts` is read-only here (add the URLs in `trail_constants.ts` using `ALERTZERO_INTERNAL_URL`)

**Interfaces — Produces** (these names are used by every later task):

```ts
export const TRAIL_RANGES = ['24h', '7d', '30d'] as const;
export type TrailRange = (typeof TRAIL_RANGES)[number];
export type TrailNodeStatus = 'completed' | 'in_progress' | 'failed' | 'skipped' | 'pending_creation' | 'unavailable';
export type TrailVerdict = 'true_positive' | 'false_positive' | 'inconclusive' | 'no_verdict';
export type TrailDecisionOutcome = 'proposal_candidate' | 'below_floor' | 'not_a_false_positive' | 'failed';
export type TrailOutcome = 'closed_as_false_positive' | 'awaiting_decision' | 'expired' | 'dismissed' | 'rejected' | 'action_failed' | 'no_action' | 'triage_failed';
export interface TrailAlertRef { id: string; verdict: TrailVerdict; confidence?: number; rationale?: string; contributingFactors?: string[]; isFocus: boolean }
interface TrailNodeBase { id: string; status: TrailNodeStatus; title: string; timestamp?: string; href?: string; unavailableReason?: string }
export type TrailNode =
  | (TrailNodeBase & { type: 'alerts'; details: { ruleName?: string; ruleId?: string; alertCount: number; severities: Record<string, number>; earlierAttempts?: number } })
  | (TrailNodeBase & { type: 'triage_sweep'; details: { executionId: string } })
  | (TrailNodeBase & { type: 'triage_batch'; details: { executionId: string; durationMs?: number; confidenceFloor?: number; autonomy?: string } })
  | (TrailNodeBase & { type: 'classification'; details: { verdict: TrailVerdict; alertCount: number; alerts: TrailAlertRef[]; confidenceMin?: number; confidenceMax?: number } })
  | (TrailNodeBase & { type: 'triage_decision'; details: { outcome: TrailDecisionOutcome; alertCount: number; alerts: TrailAlertRef[]; confidenceFloor?: number; confidenceMin?: number; mode?: 'mint' | 'join' } })
  | (TrailNodeBase & { type: 'investigation'; details: { conversationId: string; alertCount: number; investigationStatus?: string } })
  | (TrailNodeBase & { type: 'proposal'; details: { proposalId: string; revision?: number; proposalStatus?: string; category?: string; confidence?: string; expiresAt?: string; actionWorkflowId?: string; openedByEarlierBatch?: boolean; otherAlertCount?: number } })
  | (TrailNodeBase & { type: 'review'; details: { executionId: string; executionStatus?: string } })
  | (TrailNodeBase & { type: 'outcome'; details: { outcome: TrailOutcome; alertCount: number } });
export type TrailEdgeKind = 'triaged_in' | 'classified_as' | 'evaluated' | 'recorded_in' | 'opened' | 'reviewed_by' | 'resulted_in';
export interface TrailEdge { id: string; source: string; target: string; kind: TrailEdgeKind; label?: string; state: 'completed' | 'pending' | 'skipped' }
export interface Trail { batchExecutionId: string; focusAlertId?: string; nodes: TrailNode[]; edges: TrailEdge[] }
export type TrailUnavailableReason = 'not_found' | 'not_triaged' | 'pending' | 'failed' | 'forbidden';
export type TrailResolution = { kind: 'trail'; trail: Trail } | { kind: 'unavailable'; reason: TrailUnavailableReason };
export interface TrailListItem { batchExecutionId: string; startedAt: string; durationMs?: number; status: string; ruleName?: string; alertCount?: number; verdictCounts?: Partial<Record<TrailVerdict, number>> }
export interface TrailListResponse { items: TrailListItem[]; total: number; page: number; perPage: number }
export interface TrailSummary { range: TrailRange; unit: 'alerts'; truePositive: number; falsePositive: number; inconclusive: number; failed: number; pendingProposals: number }
export const ALERTZERO_TRAILS_URL: string          // `${ALERTZERO_INTERNAL_URL}/trails`
export const ALERTZERO_TRAILS_SUMMARY_URL: string  // `${ALERTZERO_TRAILS_URL}/summary`
export const ALERTZERO_TRAIL_BATCH_URL: string     // `${ALERTZERO_TRAILS_URL}/batch/{batch_execution_id}`
export const ALERTZERO_TRAIL_ALERT_URL: string     // `${ALERTZERO_TRAILS_URL}/alert/{alert_id}`
export const TRAIL_BATCH_WORKFLOW_ID = 'system-security-floor-alert-triage-batch';
export const TRAIL_REVIEW_WORKFLOW_ID = 'system-security-floor-alert-triage-review';
export const TRAIL_CLASSIFY_STEP_ID = 'classify_alerts';
export const buildTrailBatchUrl: (id: string) => string; export const buildTrailAlertUrl: (id: string) => string
```

- [ ] **Step 1: Failing test** `trail_types.test.ts`: `'builds url-encoded batch and alert urls'` (`buildTrailBatchUrl('a/b')` → `/internal/alertzero/trails/batch/a%2Fb`), `'range list is 24h, 7d, 30d'`, `'exports the three workflow and step ids'`.
- [ ] **Step 2: Run** `node scripts/jest x-pack/solutions/security/packages/kbn-alertzero-common/trails/trail_types.test.ts` — FAIL.
- [ ] **Step 3: Implement** the files exactly as in Interfaces; export all from `index.ts` as named exports.
- [ ] **Step 4: Run** the test (PASS) and `node scripts/type_check --project x-pack/solutions/security/packages/kbn-alertzero-common/tsconfig.json`.

---

### Task 3: Grouping and decision derivation (pure)

**Files:**
- Create: `alertzero/server/trails/group_alerts.ts`, `group_alerts.test.ts`
- Paths below are under `x-pack/solutions/security/plugins/alertzero/`.

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
  - `interface TrailAlertInput { id: string; tags: string[]; ruleName?: string; severity?: string; verdict?: { classification: string; confidenceScore?: number; rationale?: string; contributingFactors?: string[] } }`
  - `interface AlertGroup { key: string; verdict: TrailVerdict; decision: TrailDecisionOutcome; mode?: 'mint' | 'join'; investigationId?: string; proposalId?: string; alerts: TrailAlertInput[]; earlierAttempts: number }`
  - `parseAlertTags: (tags: string[]) => { verdictTag?: TrailVerdict; modelFp: boolean; failed: boolean; pending: boolean; investigationIds: string[]; proposalIds: string[] }` (reads `az:true_positive|false_positive|inconclusive`, `az:model_fp`, `az:triage_failed`, `az:triage_pending`, `az:triage_investigation:<id>`, `az:proposal:<id>`)
  - `groupAlerts: (alerts: TrailAlertInput[], options: { confidenceFloor?: number; ownProposalIds?: ReadonlySet<string> }) => AlertGroup[]`

Rules (from the spec): verdict comes from the step output when present, else from the tag; a classified `false_positive` at or above the floor is `proposal_candidate`, `mode` `join` when its proposal id is not in `ownProposalIds`, else `mint`; a `false_positive` below the floor (tagged `az:inconclusive` + `az:model_fp`) is `below_floor`; `true_positive` and `inconclusive` are `not_a_false_positive`; an alert with `az:triage_failed` or no verdict is verdict `no_verdict`, decision `failed`. With several `az:proposal` / `az:triage_investigation` tags an alert uses the **last** tag (tags keep insertion order) and `earlierAttempts` is the count of the others. Group key = `[verdict, decision, investigationId, proposalId]` joined.

- [ ] **Step 1: Failing tests** (names and assertions):
  - `'groups alerts with the same verdict, decision, investigation and proposal into one group'` (3 alerts → 1 group of 3).
  - `'a false positive at 0.9 with floor 0.85 is a proposal candidate'`; `'at 0.57 with floor 0.85 is below_floor'`; `'at exactly the floor is a candidate'`.
  - `'true positive and inconclusive are not_a_false_positive'`.
  - `'marks join when the proposal id is not an own proposal and mint when it is'`.
  - `'an alert tagged az:triage_failed has verdict no_verdict and decision failed'`.
  - `'uses the last of several az:proposal tags and reports earlierAttempts'` (Review Focus 4).
  - `'without a floor, a false positive is a proposal_candidate only if it has an az:proposal tag'`.
  - `parseAlertTags`: `'ignores unknown az: tags and non-az tags'`.
- [ ] **Step 2: Run** `node scripts/jest x-pack/solutions/security/plugins/alertzero/server/trails/group_alerts.test.ts` — FAIL.
- [ ] **Step 3: Implement** per the rules above (pure, no I/O).
- [ ] **Step 4: Run** — PASS. Mutation check: temporarily change the `>=` floor comparison to `>` and confirm `'at exactly the floor is a candidate'` fails; restore byte-identically.

---

### Task 4: Outcome mapping and trail assembly (pure)

**Files:**
- Create: `alertzero/server/trails/outcome.ts`, `outcome.test.ts`, `build_trail.ts`, `build_trail.test.ts`, `__fixtures__/trail_fixtures.ts`

**Interfaces:**
- Consumes: `AlertGroup`, `groupAlerts`, `parseAlertTags` (Task 3); Task 2 types.
- Produces:
  - `interface TrailSource { batch: { executionId: string; status: string; startedAt?: string; durationMs?: number; confidenceFloor?: number; autonomy?: string; ruleName?: string; ruleId?: string; href?: string }; alerts: TrailAlertInput[]; investigations: Map<string, { status: 'ok'; title?: string; investigationStatus?: string; workflowExecutionIds: string[] } | { status: 'unavailable'; reason: string }>; proposals: Map<string, { status: 'ok'; proposal: ProposalSummary } | { status: 'unavailable'; reason: string }>; reviews: Map<string, { status: 'ok'; executionStatus: string } | { status: 'unavailable'; reason: string }>; focusAlertId?: string; sweep?: { executionId: string } }`
  - `interface ProposalSummary { id: string; rootProposalId?: string; revision?: number; status: string; decision?: string; category?: string; confidence?: string; expiresAt?: string; actionWorkflowId?: string; workflowExecutionId?: string; alertIds: string[] }`
  - `buildTrail` derives `ownProposalIds` for `groupAlerts`: a proposal is the batch's own when its Investigation (`proposal.conversationId` → `investigations`) has `batch.executionId` in `workflowExecutionIds` (the batch that mints a proposal creates its Investigation with its own execution id); every other proposal an alert is tagged with is a join. A proposal whose Investigation is unavailable counts as own (never claim a join without evidence).
  - `proposalOutcome: (input: { status: string; decision?: string }) => TrailOutcome`
  - `buildTrail: (source: TrailSource) => Trail`

- [ ] **Step 1: Read** `x-pack/platform/packages/shared/kbn-proposals-common/src/proposal.ts` (`ProposalStatus` enum: `pending`, `executing`, `succeeded`, `failed`, `expired`, `no_action`, `superseded`; `proposalDecisionSchema` and its doc comments). Write `outcome.test.ts` with one test per (status, decision) combination that can occur, taking expectations from those docs: `pending`/`executing` → `awaiting_decision`; `succeeded` → `closed_as_false_positive`; `expired` → `expired`; `failed` → `action_failed`; `no_action` → `dismissed` when the decision is a dismissal, else `no_action`; `superseded` → `awaiting_decision` (the reader resolves to the latest revision; this is a defensive default). If a combination's meaning is unclear from the docs, stop and ask.
- [ ] **Step 2: Fixtures** (`trail_fixtures.ts`), each a `TrailSource`, hand-written from the batch YAML and the proposal record in the spec conversation: `mintedProposal`, `joinedProposal`, `belowFloor`, `truePositive`, `pendingCreation` (alert has `az:proposal:p1`, `proposals` has no `p1`), `batchFailed`, `unavailableHops` (investigation unavailable, review unavailable), `reTriaged` (two `az:proposal` tags).
- [ ] **Step 3: Failing tests** `build_trail.test.ts`:
  - Node and edge shape per fixture: `'minted proposal: alerts → batch → classification → decision → investigation → proposal → review → outcome'` (assert node types in order and edge kinds `triaged_in, classified_as, evaluated, recorded_in, opened, reviewed_by, resulted_in`).
  - `'joined proposal: proposal node is flagged openedByEarlierBatch and the decision says join'`.
  - `'below floor: decision node carries confidenceFloor 0.85 and confidenceMin 0.57, no proposal node, outcome no_action, investigation → outcome edge'`.
  - `'true positive ends at no_action'`.
  - `'pending creation: proposal node status is pending_creation, not unavailable'` (Review Focus 1).
  - `'batch failed: batch node failed, no classification node'`.
  - `'unavailable hops keep the rest of the trail and carry unavailableReason'` (Review Focus 5).
  - `'re-triage: alerts node details.earlierAttempts is 1'` (Review Focus 4).
  - `'focus alert: its alert ref has isFocus true and no other does'`.
  - `'every node has at most one incoming edge on the path of the focus alert'` (walk back from the focus alert's outcome node).
  - `'node and edge ids are unique and every edge endpoint exists'`.
- [ ] **Step 4: Run** `outcome.test.ts` and `build_trail.test.ts` (one jest call each) — FAIL.
- [ ] **Step 5: Implement** `proposalOutcome` and `buildTrail` (pure). Node ids: `alerts`, `batch`, `sweep`, `class:<verdict>`, `decision:<groupKey>`, `investigation:<id>`, `proposal:<id>`, `review:<executionId>`, `outcome:<groupKey>`. Investigation and proposal nodes are shared by groups (one node, several incoming edges), and edge ids are `<source>--<kind>--<target>`.
- [ ] **Step 6: Run** both test files — PASS. Mutation check: make a missing proposal map to `unavailable` instead of `pending_creation` and confirm the Review Focus 1 test fails; restore byte-identically.

---

### Task 5: Extend the workflows management client

**Files (under `alertzero/server/services/watches/`):**
- Modify: `watch_workflows_management_client.ts` (interface and `WatchWorkflowsManagementClientImpl`)
- Test: `watch_workflows_management_client.test.ts` (extend it if it exists; otherwise create it)

**Interfaces — Produces:**
```ts
searchExecutions(params: { workflowId: string; startedAfter: string; sortOrder: 'asc' | 'desc'; page: number; size: number }, spaceId: string, request: KibanaRequest): Promise<WorkflowExecutionListDto>
getStepOutputs(params: { workflowId: string; stepId: string; workflowExecutionIds: string[]; sourceIncludes?: string[] }, spaceId: string, request: KibanaRequest): Promise<Map<string, unknown>>
getExecutionInputs(executionId: string, spaceId: string, request: KibanaRequest): Promise<Record<string, unknown> | undefined>
```
(`getExecutionInputs` calls the raw `getWorkflowExecution` with `{ omitStepExecutions: true, includeInput: true, request }` and returns `context.inputs` when it is a plain object, else `undefined`; a null execution gives `undefined`. List items from `searchExecutionsView` do NOT carry `context` (verified in Task 5 Step 1), so inputs are only ever read for one execution at a time. `searchExecutions` validates that `startedAfter` parses as a date before calling (an unparseable value is silently ignored by the platform and would return everything) and throws a clear error otherwise.)
(`searchExecutions` wraps `searchExecutionsView` with `query: { term: { workflowId } }`, `statuses` unset, `includeManagedExecutions: true`, `trackTotalHits: true`; `getStepOutputs` wraps `searchStepExecutions` with `includeOutput: true` and returns the step `output` keyed by `workflowExecutionId`; executions with no such step are absent from the map.)

- [ ] **Step 1: Read** the raw API in `x-pack/platform/plugins/shared/workflows_management/server/api/workflows_management_api.ts` (`searchExecutionsView`, `searchStepExecutions`, `getWorkflowExecution`) and `get_workflow_execution.ts`, and answer in the task notes: (a) does a list item carry `context`, and does `context.inputs` hold `rule_name`, `alert_ids`, `confidence_floor`, `autonomy`? (b) what does `startedAfter` accept? Do not guess: read the types and an existing test that builds an execution with inputs. Finding (done): list items do not carry `context`; the executions mapping is `dynamic: false`, so an execution cannot be searched by an alert id in its inputs. Decision (user): list rows derive from step output + alerts (Task 7); the single-trail route reads inputs for one execution with `getExecutionInputs`.
- [ ] **Step 2: Failing tests** with a mock of the raw API: `'searchExecutions passes workflowId term, startedAfter, sort and paging to searchExecutionsView with the request'`; `'getStepOutputs returns a map keyed by workflowExecutionId and omits executions without the step'`; `'getStepOutputs returns an empty map for an empty id list without calling the API'`; `'getExecutionInputs returns context.inputs of the execution'`, `'getExecutionInputs returns undefined for a null execution or when inputs is not an object'`; `'searchExecutions rejects an unparseable startedAfter'`.
- [ ] **Step 3: Run** `node scripts/jest x-pack/solutions/security/plugins/alertzero/server/services/watches/watch_workflows_management_client.test.ts` — FAIL.
- [ ] **Step 4: Implement** both methods in the interface and the impl. If the existing local structural type of the management API lacks these methods, extend it there (the file notes it is typed locally to avoid a project-reference cycle).
- [ ] **Step 5: Run** the test file — PASS; type check `node scripts/type_check --project x-pack/solutions/security/plugins/alertzero/tsconfig.json` (in the background; it is slow) and fix errors in files you touched.

---

### Task 6: Readers and the trail resolvers

**Files (under `alertzero/server/trails/`):**
- Create: `readers/alerts_reader.ts`, `readers/conversations_reader.ts`, `readers/proposals_reader.ts`, `readers/executions_reader.ts`, `readers/classify_output.ts`, `resolve_trail.ts`, `find_batch_for_alert.ts`, and `*.test.ts` for each of `resolve_trail`, `find_batch_for_alert`, `alerts_reader`, `classify_output`.

**Interfaces:**
- Consumes: Tasks 2, 3, 4, 5.
- Produces:
  - `interface TrailDeps { management: WatchWorkflowsManagementClient; esClient: ElasticsearchClient; conversations: ConversationPublicClient; getLatestRevisions: (rootIds: string[], spaceId: string) => Promise<Map<string, Proposal>>; spaceId: string; request: KibanaRequest; logger: Logger }`
  - `parseClassifyOutput: (output: unknown) => { verdicts: Array<{ alertId: string; classification: string; confidenceScore?: number; rationale?: string; contributingFactors?: string[] }>; missingAlertIds: string[]; truePositiveCount?: number; falsePositiveCount?: number; inconclusiveCount?: number } | undefined` (reads the `classify_alerts` step output: `verdicts[]` with `alert_id`, `classification`, `confidence_score`, `rationale`, `contributing_factors`; `missing_alert_ids`; the `*_count` fields; returns `undefined` for anything that is not an object; ignores malformed verdict entries). Task 7 reuses it.
  - `readAlerts: (esClient: ElasticsearchClient, spaceId: string, ids: string[]) => Promise<TrailAlertInput[]>` (query `.alerts-security.alerts-<spaceId>`, `ids` query, `_source` limited to the fields in Global Constraints; at most 100 ids per call).
  - `resolveTrail: (input: { batchExecutionId: string; focusAlertId?: string; earlierAttempts?: number }, deps: TrailDeps) => Promise<TrailResolution>`
  - `findBatchForAlert: (input: { alertId: string }, deps: TrailDeps) => Promise<TrailResolution>`

Behaviour:
- `resolveTrail`: read the batch execution (`management.getWorkflowExecution`; null → `unavailable/not_found`) and its inputs (`management.getExecutionInputs`: `rule_name`, `rule_id`, `confidence_floor`, `autonomy`; absent inputs leave those fields undefined); read `classify_alerts` output via `getStepOutputs` (alert ids = `verdicts[].alert_id` ∪ `missing_alert_ids`; if the step output is absent, use `inputs.alert_ids` from `getExecutionInputs`); read alerts; read the distinct Investigation ids from tags with `conversations.bulkGet` (a throw or absent id becomes `status: 'unavailable'` with the reason); read the distinct proposal ids with `getLatestRevisions` (catch `ProposalLookupTruncatedError`, mark every id `unavailable`); read each proposal's review execution from `workflowExecutionId` with `management.getWorkflowExecution` (null → `unavailable`); call `buildTrail`.
- `findBatchForAlert`: read the alert (absent → `unavailable/not_found`); none of the `az:` tags → `not_triaged`; `az:triage_pending` and no run found → `pending`; list batch runs started after the alert's `@timestamp`, oldest first, up to 4 pages of 25 (`MAX_ALERT_SCAN_PAGES = 4`); read their `classify_alerts` outputs in one `getStepOutputs` call per page; every run whose verdict ids ∪ `missing_alert_ids` contains the alert id is a match; use the latest match, pass `earlierAttempts = matches - 1` and `focusAlertId` to `resolveTrail`; no match → `unavailable/not_found` (or `failed` if the alert has `az:triage_failed`). **Never** use an Investigation's `workflow_execution_ids` to name the alert's batch (Review Focus 2).

- [ ] **Step 1: Failing tests** with fakes for `TrailDeps`. Also `classify_output.test.ts`: `'parses verdicts, missing ids and counts'`, `'returns undefined for null, a string and an array'`, `'drops a verdict entry without alert_id'`.
  Tests:
  - `resolveTrail`: `'builds a trail from the execution, step output, alerts, investigations, proposals and reviews'` (assert node types); `'batch execution null → unavailable not_found'`; `'a conversation read that throws becomes an unavailable investigation node and the trail still has a proposal node'`; `'proposal lookup truncated marks proposals unavailable'`; `'review execution null marks the review node unavailable'`; `'a proposal id with no record yields pending_creation'` (Review Focus 1, 5).
  - `findBatchForAlert`: `'finds the run whose classify_alerts output contains the alert'`; `'a joined alert is matched by its own batch, not the owner investigation batch'` (fixture: alert tagged with the owner's `az:triage_investigation`, whose conversation `workflow_execution_ids` names a different run; assert the returned trail's `batchExecutionId` is the scan match and that `conversations.get`/`bulkGet` was not used to pick it) (Review Focus 2); `'no match → unavailable not_found'` (Review Focus 3); `'untagged alert → not_triaged'`; `'pending alert → pending'`; `'two matching runs → latest chosen and earlierAttempts 1'` (Review Focus 4); `'stops after MAX_ALERT_SCAN_PAGES pages'`.
  - `alerts_reader`: `'requests at most the listed _source fields and maps tags and rule fields'`; `'returns [] for an empty id list without calling Elasticsearch'`.
- [ ] **Step 2: Run** each test file (one jest call per file) — FAIL.
- [ ] **Step 3: Implement** the readers and both resolvers. Use the request-scoped ES client pattern from `server/routes/hunt/hunt_es_client.ts:21-26` for `esClient`, and `await getAgentBuilderConversations().getScopedClient({ request })` for conversations. `readConversations` reads the Investigation `metadata.status` and `metadata.workflow_execution_ids` (validated: `Array.isArray` and every element a string, else `[]`). `workflow_execution_ids` is used **only** to tell a minted proposal from a joined one in `buildTrail`; it is never used to choose an alert's batch (Review Focus 2).
- [ ] **Step 4: Run** the test files — PASS. Mutation check on Review Focus 2: temporarily make `findBatchForAlert` take the batch from the Investigation metadata and confirm the joined-alert test fails; restore byte-identically.

---

### Task 7: List and summary services

**Files (under `alertzero/server/trails/`):** Create `list_trails.ts`, `list_trails.test.ts`, `trail_summary.ts`, `trail_summary.test.ts`.

**Interfaces:**
- Consumes: Tasks 2, 5, and `parseClassifyOutput` from Task 6 (`server/trails/readers/classify_output.ts`).
- Produces:
  - `rangeToStart: (range: TrailRange, now?: Date) => string` (ISO start; `24h` = now − 24h etc.)
  - `listTrails: (input: { range: TrailRange; page: number; perPage: number }, deps: Pick<TrailDeps, 'management' | 'spaceId' | 'request'>) => Promise<TrailListResponse>`
  - `getTrailSummary: (input: { range: TrailRange }, deps: Pick<TrailDeps, 'esClient' | 'spaceId'> & { countPendingProposals: () => Promise<number> }) => Promise<TrailSummary>`

Behaviour: `listTrails` calls `management.searchExecutions({ workflowId: TRAIL_BATCH_WORKFLOW_ID, startedAfter, sortOrder: 'desc', page, size })`, then one `getStepOutputs` call for the page (`sourceIncludes` limited to the verdict counts and alert id lists) and `parseClassifyOutput` to fill `verdictCounts` and `alertCount` (= verdict ids ∪ `missing_alert_ids`); the rule name comes from one `readAlerts` call with the first alert id of each run (deduplicated, at most `perPage` ids; take `ruleName`). A run with no `classify_alerts` output (running, queued or failed before classification) is still a row, with `ruleName`, `alertCount` and `verdictCounts` undefined. Never read inputs per row. `getTrailSummary` is one aggregation on `.alerts-security.alerts-<spaceId>`: range filter on `@timestamp` and a terms aggregation on `kibana.alert.workflow_tags` restricted by `include` to `az:true_positive`, `az:false_positive`, `az:inconclusive`, `az:triage_failed`; `falsePositive` counts only alerts with `az:false_positive` (below-floor ones are `inconclusive`); `pendingProposals` comes from the injected callback.

- [ ] **Step 1: Failing tests:** `rangeToStart` for all three ranges with a fixed `now`; `listTrails`: `'maps executions to rows with verdict counts from the step outputs'`, `'a range with no executions returns items [] and total 0'`, `'a page beyond total returns an empty page'` (Review Focus 5), `'a row whose step output is missing still returns with undefined counts'`; `getTrailSummary`: `'sends one search with the range filter and the tags terms aggregation'` (assert the request body), `'maps buckets to the five tiles and defaults missing buckets to 0'`.
- [ ] **Step 2: Run** each test file — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.

---

### Task 8: Routes and registration

**Files (under `alertzero/server/routes/trails/`):** Create `list_trails.ts`, `get_trail_summary.ts`, `get_trail_by_batch.ts`, `get_trail_by_alert.ts`, `trail_route_deps.ts` (builds `TrailDeps` from `RouteDependencies` and the request), and a `.test.ts` for each route. Modify `alertzero/server/routes/register_routes.ts` (register the four routes) and `register_routes.test.ts` if it counts routes.

**Interfaces:**
- Consumes: Tasks 2, 6, 7, `RouteDependencies` (`getWorkflowsManagement`, `getAgentBuilderConversations`, `getClusterClient`, `getHuntServices().getProposalsService()`, `getSpaceId`).
- Produces: registrations `registerListTrailsRoute`, `registerGetTrailSummaryRoute`, `registerGetTrailByBatchRoute`, `registerGetTrailByAlertRoute`, each `(deps: RouteDependencies) => void`. Responses: list → `TrailListResponse`; summary → `TrailSummary`; batch and alert → `TrailResolution` (HTTP 200 for both kinds; `unavailable` is data, not an error). Validation errors 400; `getWorkflowsManagement()` undefined → 503 `{ message: 'Workflows management is unavailable' }`.
- Query/params: `range` is `schema.oneOf` of the three literals (default `24h`); `page` ≥ 1, `perPage` 1–50 (default 20); `batch_execution_id` and `alert_id` are `boundedString({ maxLength: 128 })`; `focusAlertId` optional, same bound.

- [ ] **Step 1: Failing tests** per route using `route_context.mock.ts` and the pattern in the sibling route tests: `'registers GET <url> with access internal, alertzero_read (and proposals read where the proposals service is used)'`; `'rejects a range outside 24h/7d/30d with 400'`; `'rejects perPage 51 and an alert_id longer than the bound'`; `'returns 503 when workflows management is unavailable'`; `'returns the service result as the body'`; `'returns 200 with kind unavailable for an unresolved alert'`.
- [ ] **Step 2: Run** each route test file — FAIL.
- [ ] **Step 3: Implement** the routes (versioned, `withAlertZeroEnabled`, privileges per Global Constraints; the trail-by-batch and trail-by-alert and summary routes use the proposals service so they carry `ApiPrivileges.read('proposals')`; the list route does not). `countPendingProposals` uses the proposals service `list({ status: 'pending', origin: 'alertzero', size: 1, ... })` and returns `total` (read `ListProposalsQuery` in `kbn-proposals-common` for the exact filter names).
- [ ] **Step 4: Run** all four test files and `register_routes.test.ts` — PASS; `node scripts/eslint` on the new files.

---

### Task 9: Public data layer, Trails page shell and navigation

**Files (under `alertzero/public/`):**
- Create: `hooks/use_trails_api.ts`, `hooks/use_trails_api.test.ts`, `pages/trails/trails_page.tsx`, `trail_range_panel.tsx`, `trail_list.tsx`, `trail_url_state.ts`, `translations.ts`, and a `.test.ts(x)` beside each of `trail_url_state`, `trail_range_panel`, `trail_list`, `trails_page`.
- Modify: `routes.tsx` (add `<Route path="/trails" exact component={TrailsPage} />`), `deep_links.ts` and `deep_links.test.ts`, `src/platform/packages/shared/deeplinks/security/deep_links.ts` (add `alertZeroTrails` to `SecurityPageName`, following `alertZeroWatches`), `x-pack/solutions/security/packages/navigation/src/navigation_tree/alertzero_navigation_tree.ts` and the two `navigation_tree.test.ts` files (security_solution_ess, security_solution_serverless); `app_chrome/translations.ts` (`NAV_TRAILS`).

**Interfaces:**
- Produces: `useTrails(params: { range: TrailRange; page: number; perPage: number })`, `useTrailSummary(range: TrailRange)`, `useTrailByBatch(batchExecutionId?: string, focusAlertId?: string)`, `useTrailByAlert(alertId?: string)` (react-query hooks over `http.get` with the Task 2 URL builders; follow `hooks/use_proposals_api.ts` for the query-key and `http` usage pattern and add keys to `query_keys.ts`); `parseTrailUrlState(search: string): { range: TrailRange; trail?: string; alert?: string; page: number }` and `buildTrailUrlSearch(state): string`.

- [ ] **Step 1: Failing tests:** `trail_url_state`: `'defaults to 24h page 1'`, `'ignores an invalid range'`, `'round-trips range, trail, alert and page'`; hooks: `'useTrails requests the list url with range, page and perPage'`; `trail_range_panel`: `'renders the three range options with 24h selected by default and five tiles'`, `'calls onRangeChange with 7d'`; `trail_list`: `'renders a row per item with rule, alert count and verdict counts'`, `'renders an empty state for no items'` (Review Focus 5), `'calls onSelect with the batch execution id when a row is activated'`; `trails_page`: `'shows an error callout when the list request fails and still renders the panel'`; `deep_links.test.ts`: the new Trails link is present.
- [ ] **Step 2: Run** each test file — FAIL.
- [ ] **Step 3: Implement** the hooks, URL state, panel (`EuiButtonGroup` for the range plus `EuiStat` tiles; tiles state their unit), list (`EuiBasicTable` with pagination), page (`AlertZeroPageSection` and `AlertZeroPageHeader` as in `conversations_page.tsx`; range and selection read and written through the router's location search), route, deep link, nav tree entry and translations. The flyout is a placeholder prop (`renderFlyout?`) until Task 10.
- [ ] **Step 4: Run** the new tests plus `deep_links.test.ts` and the two `navigation_tree.test.ts` files (one jest call each); update their snapshots/expectations only for the new link.

---

### Task 10: Trail graph view model, node cards and flyout

**Files (under `alertzero/public/pages/trails/graph/`):** Create `trail_view_model.ts`, `trail_view_model.test.ts`, `trail_node_card.tsx`, `trail_alert_group_card.tsx`, `trail_graph.tsx`, `trail_node_card.test.tsx`, `trail_alert_group_card.test.tsx`, `trail_graph.test.tsx`; and `../trail_flyout.tsx` with `trail_flyout.test.tsx`. Modify `trails_page.tsx` to render the flyout.

**Interfaces:**
- Consumes: Task 1 `GraphCanvas`, `CanvasNode`, `CanvasEdge`; Task 2 `Trail`; Task 9 hooks.
- Produces: `toCanvas(trail: Trail): { nodes: CanvasNode<TrailNode>[]; edges: CanvasEdge[]; highlightedNodeIds: string[] }` (highlighted = nodes on the path from `alerts` to the outcome of the focus alert's group); `getTrailNodeSize(node: CanvasNode<TrailNode>): { width: number; height: number }` (group cards grow with `min(alertCount, 5)` listed rows); `TrailGraph: React.FC<{ trail: Trail }>`; `TrailFlyout: React.FC<{ batchExecutionId?: string; alertId?: string; onClose: () => void }>`.

- [ ] **Step 1: Failing tests:**
  - `toCanvas`: `'maps trail edges to canvas edges keeping label and state'`; `'highlights only the path of the focus alert'`; `'returns no highlights without a focus alert'`.
  - `trail_node_card`: `'shows title, status badge and the key fact for each node type'` (table-driven over the nine types); `'an unavailable node shows its reason'`; `'a node with href renders a link to it'`.
  - `trail_alert_group_card`: `'shows the alert count'`; `'expands to list alerts and highlights the focus alert'`; `'a below_floor decision card states the confidence and the floor'` (assert both numbers are in the text); `'lists at most the group size and never more than the alerts it was given'`.
  - `trail_graph`: `'renders one card per node'`.
  - `trail_flyout`: `'loads the trail by batch id and renders the graph'`; `'loads the trail by alert id when only an alert is given'`; `'shows an empty prompt with the reason for an unavailable resolution'`; `'shows a loading state and an error state'`.
- [ ] **Step 2: Run** each file — FAIL.
- [ ] **Step 3: Implement** the view model (`getTrailNodeSize` constants in one place), cards (EUI `EuiPanel`, `EuiBadge`, `EuiIcon`, `EuiLink`; Emotion styles from EUI tokens; one `nodeTypes` entry per trail node type, with `classification` and `triage_decision` using the group card), `TrailGraph` over `GraphCanvas` (left to right, `interactive`), and `TrailFlyout` (`EuiFlyout`; picks `useTrailByBatch` or `useTrailByAlert`). Wire it in `trails_page.tsx` from the URL state.
- [ ] **Step 4: Run** the files — PASS; `node scripts/type_check --project x-pack/solutions/security/plugins/alertzero/tsconfig.json` (background).

---

### Task 11: Entry points

**Files (under `alertzero/public/`):** Modify the proposal card in the queue (find the component that renders a queue proposal in `pages/conversations/queue/queue_section.tsx` and what it renders; if it comes from `@kbn/proposals-ui`, use its supported composition point or action slot rather than editing that package); create `pages/trails/trail_link.ts` and `trail_link.test.ts`; modify `pages/conversations/*.test.tsx` that cover the card.

**Interfaces:**
- Produces: `buildTrailPath(alertId: string): string` (returns `/trails?alert=<id>`, via `buildTrailUrlSearch`); `getFirstAlertId(actionInput: unknown): string | undefined` (reads `actionInput.alertIds[0]`, validating it is an array of strings).

- [ ] **Step 1: Failing tests:** `getFirstAlertId`: `'returns the first alert id'`, `'returns undefined for a missing or non-array alertIds'`, `'returns undefined for a non-string first element'`; `buildTrailPath` url-encodes the id; the queue card test: `'renders a View trail link for a proposal whose actionInput has alert ids'` and `'renders no link when it has none'`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** If the queue item type does not expose `actionInput`, stop and report with the options (extend the server decoration in `conversation_proposals_service.ts`, or hide the link).
- [ ] **Step 4: Run** the new and touched tests — PASS.

---

### Task 12: Functional tests (Scout API) — owned by the functional-test implementer

**Files:** Scout API specs under `x-pack/solutions/security/plugins/security_solution/test/scout_alertzero/api/tests/trails/` (the existing Scout alertzero location). Read `scout-api-testing`, `scout-create-scaffold` and the existing specs in that folder before writing.

- [ ] **Step 1:** `trails.spec.ts` covering: `'GET trails rejects a range outside 24h/7d/30d with 400'`; `'GET trails returns items and total for an authorised user'` (an empty range is fine: assert shape); `'GET trails/summary returns the five counters'`; `'GET trails/alert/{id} for an unknown alert returns kind unavailable'`; `'GET trails/batch/{id} for an unknown execution returns kind unavailable not_found'`; `'a user without the alertzero read privilege gets 403 on each route'`. Seeding a real batch trail is not required; do not fake executions.
- [ ] **Step 2: Run** `node scripts/scout run-tests --arch stateful --domain classic --testFiles <spec>` (start the server once with `start-server` and reuse it). Expect PASS.
- [ ] **Step 3:** review the spec with `scout-best-practices-reviewer` (and `security-scout-best-practices-reviewer`).

---

### Task 13: Final validation and docs

- [ ] **Step 1:** `node scripts/i18n_check --fix` for the `alertzero` plugin namespace; fix any missing or duplicate ids.
- [ ] **Step 2:** `node scripts/type_check --project` for each of `alertzero`, `kbn-alertzero-common`, `kbn-alertzero-graph`, and the navigation package (one call each).
- [ ] **Step 3:** `node scripts/eslint` on every changed and new file (explicit paths), then re-run each new Jest file.
- [ ] **Step 4:** Add a "Trails" section to `alertzero/README.md` (what a trail is, the four routes, how an alert is mapped to its batch run, known limits: retention and the 4-page scan) and update `kbn-alertzero-graph/README.md` with the follow-up note to migrate the cloud graph.
- [ ] **Step 5:** `git diff --stat -- x-pack/solutions/security/packages/kbn-cloud-security-posture` shows no output.
