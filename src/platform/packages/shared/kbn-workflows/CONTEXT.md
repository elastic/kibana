# Workflows domain glossary

This file is the canonical vocabulary for the `@kbn/workflows` package family and the `workflows_management` plugin. It is a glossary only — no implementation detail, no spec content. Link here from READMEs and ADRs when introducing a term; update it when a term sharpens.

---

## Core graph concepts

**logical graph**
The output of `graph_layout/transform_workflow_to_graph.ts`. A placement-independent description of nodes and edges derived from the workflow YAML. Does not know about pixel coordinates. Distinct from the _execution graph_.

**execution graph**
The output of `graph/build_execution_graph/build_execution_graph.ts`. A compiled step graph used by the execution engine. The `EnterTryBlock`/`ExitTryBlock` diamond pattern for `on-failure.fallback` lives here, not in the logical graph.

**section**
A `type: section` step that groups sibling steps under a name (and optional `title`) for reading. It is transparent to execution: `createStepsSequence` in the execution-graph builder inlines its steps in its place (`inlineSections`), so a section never becomes an execution node and never has a step execution. A section with no steps is valid and runs as a no-op. Sections cannot nest, at any depth, and cannot carry `if`, `on-failure`, `timeout`, `foreach` or `max-step-size`. Not a child workflow (that is `workflow.execute`).
_Avoid_: sub-workflow, block (both already mean something else here), group (reserved for the `foreachGroup` canvas node).

**layout key**
A stable string of the logical graph's layout-relevant shape (node ids and sizes, edge endpoints, groups, lanes, branch structure), derived from the `TransformResult` by `computeLayoutKey` in `kbn-workflows-ui`'s `use_workflow_layout.ts`. It is the memo key for the layout: layout is recalculated only when the key changes, so edits that don't change the structure (descriptions, params, expressions) never re-run dagre.

**node ref**
An entry in `TransformResult.nodeRefs` mapping a graph node id to a workflow step name and position. The canonical bridge between the rendering layer (which knows node ids) and the mutation layer (which knows step names).

**bypass lane node**
A synthetic node emitted when a branch of an `if`/`switch`/`parallel` is empty. Its position identifies the empty branch as an insertion target with `{ mode: 'branch', stepName: '<owner>', branch: BranchSlot }` in `WorkflowGraphInsertionContext`.

**join node**
A synthetic node where branch exits converge before the next step. The transform stores joins with the bypass lane nodes and identifies each join's owning fork in `forkNodeToJoinId`.

**lane**
The cross-axis extent occupied by the nodes reachable exclusively via **one out-edge of a fork**,
within one laid-out graph. A fallback owner is a fork: its spine edge and its failure edge each
have a lane, even though only the latter is a child slot.

Lanes of one fork are **ordered** in slot declaration order (the order the slot's edge appears in
the graph's edge list), not dagre's output. That order is enforced only between boxes that share a
rank band — lanes occupying disjoint ranks may interleave on the cross axis. Lanes are **not**
disjoint intervals.

A join sits outside its fork's sibling branch lanes. A fork and its join can both belong to an
enclosing fallback lane.

**isMerge (edge property)**
An edge property set when multiple edges converge on the same target. It enables shared merge-bus routing.

**container step**
A step whose body renders as a group box on the canvas. The set is `CONTAINER_STEP_TYPES = new Set(['foreach', 'while', 'section'])`. The transform's node type literal `'foreachGroup'` is a legacy misnomer: it also covers `while` and `section` steps. A `section` is rendered by its own React Flow node type, `'sectionGroup'`, which `use_workflow_layout` assigns after layout. A **collapsed** section is not a container at all: the transform (given `collapsedSections`) emits one plain `step` node for it, with `data.section.memberStepNames` listing the steps it hides, and no group, inner nodes or lanes.

**container members vs container descendants**
`ForeachGroup.innerNodes` holds **members** — the direct children of the container's body. A nested container (a `foreach` inside a `foreach`) contributes its *container node* to the parent's `innerNodes` and pushes its own body as a **sibling** entry in `foreachGroups` (see `transform_workflow_to_graph.ts`). Any layout pass that moves a container must carry **all descendants** transitively (the `containerDescendants` closure from `buildContainerDescendants`), not just members. Carrying only members moves the nested container node while leaving its body behind, displacing grandchildren by the shift delta and rendering them outside their box.

**fork head**
A direct target of a source node with two or more outgoing spine edges, where the target is *not* reachable from any sibling target. Fork heads are mutually exclusive branch heads and are aligned onto a shared main-axis rank by §3.5 of `layout_graph_with_lanes.ts`. A node that *is* reachable from a sibling target is a **transitive successor** of that sibling and must not be aligned — aligning it collapses two ranks and destroys the non-overlap guarantee.

---

## Authoring concepts (inline graph editing)

**port**
The interactive attachment point on a node: a rest dot, an expanded blue pin, and a hit box. This is the affordance the user interacts with. A port _renders_ one or more ReactFlow `Handle` primitives but is not the same thing.

**handle**
Strictly the ReactFlow `<Handle>` primitive. Every port renders at least one handle. Named handles (`then` / `else` / `step` / `fallback`) are required once a node has more than one handle of a given type.

**anchor step**
The step that an insertion is addressed _relative to_ in `WorkflowGraphInsertionContext`. Always qualified ("the anchor step"), never bare "anchor" (to avoid confusion with the retired POC concept `WorkflowGraphAnchorRect`, which is dead scope).

**`BranchSlot`**
The subset of `StepChildSlot` that a user can address as a branch:
`Extract<StepChildSlot, { kind: 'steps' | 'else' | 'branch' | 'case' | 'default' }>`. Excludes
`fallback` and `iteration-fallback`, which `WorkflowGraphInsertionContext` addresses via
`mode: 'fallback'`. Used as the `branch` field in the `mode: 'branch'` insertion context.

**`WorkflowGraphInsertionContext`**
The typed address for a graph gesture:
```ts
type WorkflowGraphInsertionContext =
  | { mode: 'trigger' }
  | { mode: 'after';    stepName: string }
  | { mode: 'branch';   stepName: string; branch: BranchSlot }
  | { mode: 'fallback'; stepName: string };
```
`mode: 'after'` covers any flow port. `mode: 'branch'` addresses the head of an empty branch (the bypass-lane node). `mode: 'fallback'` addresses the red failure port.

**snippet**
Generated step YAML produced by `generateBuiltInStepSnippet` / `generateConnectorSnippet`. Not "template" (that term is taken by the POC's out-of-scope template-recommendation feature) and not "fragment".

**`canAuthor`**
The single boolean gate for all graph editing affordances: `!useWorkflowEditorReadOnly() && definition !== undefined`. Ports vanish (not gray out) when false.

---

## Fallback / failure concepts

**fallback steps**
The steps listed under `on-failure.fallback` in the YAML. Retires: "error handling steps", "error route".

**failure edge**
The graph edge traversed _on failure_, connecting a step to the head of its fallback steps. `GraphEdge.isFailure: true`. Retires: "error edge".

**fallback lane**
The placed row or column holding a step's fallback steps in the rendered graph. Retires: "error branch".

**`on-failure` vs `fallback`**
Both appear in the schema: `on-failure` is the container map (which also holds `retry`, `continue`, etc.); `fallback` is the key inside that map holding the list of fallback steps. The `error`/`failure` split follows this: `GraphEdge.isFailure` describes traversal; `fallback` and `fallbackTarget`/`fallbackConnected` describe the steps and their authoring state.

**`continue` (boolean or string)**
A key inside `on-failure` that, when `true` (or a template expression that evaluates to a truthy value), suppresses re-throwing after the fallback path has run. Writing `fallback` without `continue` leaves the workflow still failing after fallback — the execution graph's `ExitTryBlock` re-throws. Writing `continue: true` converts "notify on failure" into "swallow the failure". These are separate operations with different semantics; the graph authoring surface writes them separately.

**fallback lane shape (two variants)**
The rendered layout has two shapes depending on `continue`:
- `fallback` alone → terminating lane. `ExitTryBlock` re-throws; no return corridor is drawn. The fallback steps are a side column with no edge back to the spine.
- `fallback` + `continue: true` (or any truthy template) → rejoining lane, re-entering the owner's next sibling. Reuses `isMerge` / `buildMergeBusPath` on the join edge.

---

## Human-in-the-loop (`waitForInput`)

**responder**
The person who answers a `waitForInput` step. Distinct from the workflow _author_, who writes the step's `message` and `schema`.
_Avoid_: user, operator (both used elsewhere for different roles), approver (one response shape among several, not the general term).

**response surface**
One of the UIs a responder can use to answer a `waitForInput` step: the Inbox flyout, the external (Slack-linked) HTML form, or the Kibana execution view. Each renders a different subset of `with.schema`.
_Avoid_: resume UI, answer screen.

**form field**
One property of `with.schema`, as the author edits it in the visual builder — a label, an answer type, and whether it's required or has a default. Distinct from the underlying JSON Schema property, which is its serialized form.
_Avoid_: schema property (reserve for the JSON Schema level), question (Slack/competitor term, not used here).

**response**
The value a responder submits, read downstream as `steps.<name>.output.response.<key>`. Distinct from the step's `output`, which also carries audit fields (`respondedBy`, `respondedAt`, `channel`).
_Avoid_: answer, submission.

**message**
The `with.message` string shown to the responder above the form fields. Liquid-rendered, plain text on every response surface today.
_Avoid_: prompt (reserved for LLM-facing text elsewhere in the codebase).

## Code / copy divergence (intentional)

Internal vocabulary is schema-aligned (`fallback`, `isFailure`, `fallbackTarget`) regardless of what design settles on for user-facing copy ("Add error handling" vs "Add fallback steps" — pending design sign-off per ADR-0004). `CONTEXT.md` records the mapping so the divergence is intentional rather than rot.
