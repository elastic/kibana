# AlertZero Trails Graph — Connector Nodes and Visual Language (follow-up plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Show every link of a trail as a **connector node** (a pill between two nodes), as the cloud entity graph does for events and relationships, and give the trail nodes the entity-graph look: card spacing, a clear icon and color per node type, an origin ring on the alerts node, and a blinking ring on in-progress nodes.

**Spec:** `docs/superpowers/specs/2026-11-20-alertzero-alert-chain-graph-design.md` (see its "Revision 3" addendum) and the first plan `docs/superpowers/plans/2026-11-20-alertzero-trails-graph.md` (its Global Constraints still apply).

**Approved by the user (this conversation):**
- Four connector types covering the seven link kinds; connectors live in the **shared model** (the server emits them), not only on the client.
- Node look as in the proposal below; pending ring in **warning (amber)**.

## Global Constraints (in addition to the first plan's)

- Cloud graph reference (read-only, do not edit): `x-pack/solutions/security/packages/kbn-cloud-security-posture/graph/src/components/node/{entity_card_node.tsx,styles.tsx,event_node/*,relationship_node/*}`, `graph/layout_graph.ts`, `edge/*`. Visual facts to copy: entity card 300 px wide, `NODE_BORDER_RADIUS = 12`, thin `borderBasePlain` border, `backgroundBasePlain`, header 60 px (`padding: 0 12px`, `gap: 8px`), icon box 40x40 (radius 12, `backgroundBaseSubdued`), name `EuiText xs` bold, subtitle `EuiText xs` subdued; metadata grid under a top border with cells `padding: size.m`, `gap: size.xxs`, label `<strong>`, value `xs`; connector pill 220 wide, 26 px tall, `border-radius: 9999px`, `padding: 6px 8px`, 1 px border, layout box 220x72; `ranksep` 60; origin ring = `position:absolute; inset: -euiTheme.size.s; border-radius: calc(12px + size.s); border: thin solid colors.primary; pointer-events: none` as an `aria-hidden` sibling so `overflow: hidden` does not clip it; arrowheads only on edges whose target is NOT a connector.
- Animation: only inside `euiCanAnimate` (from `@elastic/eui`); animate opacity only; period about 1.2 s; the reduced-motion variant is a static ring. Pattern: `entities_grid_styles.ts` `loadingPulse` in security_solution public.
- Connector kinds (const in `@kbn/alertzero-common`): `execution`, `verdict`, `record`, `outcome`. Mapping from the existing link kinds: `triaged_in`, `reviewed_by` -> `execution`; `classified_as`, `evaluated` -> `verdict`; `recorded_in`, `opened` -> `record`; `resulted_in` -> `outcome`.
- The server model and all UI strings stay free of server `title`/`label` display (UI uses i18n by type), as before.
- No git add/commit by implementers; one jest call per file; nvm Node from `.nvmrc`.

## Palette and icons (approved; icon names are suggestions, each must exist in the repo's EUI version: check the icon type list before using)

| Node | Icon | Color |
|---|---|---|
| alerts | `bell` | danger |
| triage_batch, triage_sweep | `play` | primary |
| classification | `securitySignal` | by verdict: true_positive danger, false_positive success, inconclusive warning, no_verdict subdued |
| triage_decision | `compass` | accent |
| investigation | `folderOpen` | primary |
| proposal | `flag` | warning |
| review | `check` | primary |
| outcome | `checkInCircleFilled` | by outcome: closed_as_false_positive success, awaiting_decision warning, expired/dismissed/no_action subdued, rejected/action_failed/triage_failed danger |
| connector (pill badge) | execution `play`, verdict `securitySignal`, record `folderOpen`, outcome `checkInCircleFilled` (smaller, same colors as the pill's link target type) | pill: `backgroundLightPrimary` background, `borderBasePlain` border, `textHeading` text (as the cloud event pill) |

The color tints the icon box (`backgroundLight<Color>` token) and the icon (`<color>` token); the card border and background stay neutral, as in the entity card.

---

### Task 14: Connector nodes in the shared model, the server builder and the focus walk

**Files:**
- Modify: `x-pack/solutions/security/packages/kbn-alertzero-common/trails/trail_types.ts` (+ `trail_types.test.ts`), `index.ts` exports.
- Modify: `x-pack/solutions/security/plugins/alertzero/server/trails/build_trail.ts` (+ `build_trail.test.ts`, `__fixtures__/trail_fixtures.ts`), and any server test that asserts edges/node lists (grep `resolve_trail.test.ts`, `find_batch_for_alert.test.ts`, route tests, `list_trails` is unaffected).
- Modify (minimal UI adaptation so the plugin keeps working): `public/pages/trails/graph/trail_view_model.ts` and `trail_focus_path.ts` (+ tests), `trail_graph.tsx` / `trail_node_card.tsx` / `trail_node_content.ts` only as far as needed so a `connector` node renders with the generic card and the type check passes (the real pill comes in Task 15).
- Modify: Scout spec `x-pack/solutions/security/plugins/security_solution/test/scout_alertzero/api/tests/trails.spec.ts` only if an assertion depends on node/edge shape (it should not).

**Interfaces — Produces (in `@kbn/alertzero-common`):**
```ts
export const TRAIL_CONNECTOR_KINDS = ['execution', 'verdict', 'record', 'outcome'] as const;
export type TrailConnectorKind = (typeof TRAIL_CONNECTOR_KINDS)[number];
export const TRAIL_CONNECTOR_KIND_BY_LINK: Readonly<Record<TrailEdgeKind, TrailConnectorKind>>; // mapping in Global Constraints
// new member of the TrailNode union:
(TrailNodeBase & { type: 'connector'; details: { connectorKind: TrailConnectorKind; linkKind: TrailEdgeKind; sourceId: string; targetId: string } })
```
`TrailEdge` keeps its shape (`id`, `source`, `target`, `kind`, `label?`, `state`); `kind` is the LINK kind and is the same on both edges of a link.

**Builder behaviour:** every link the builder used to emit as one edge `S -kind-> T` (all seven kinds, including the skipped/pending ones) becomes: one connector node `connector:<kind>:<S>:<T>` with `status` mirroring the old edge state (`completed` -> `completed`, `pending` -> `in_progress`, `skipped` -> `skipped`) and details `{ connectorKind: TRAIL_CONNECTOR_KIND_BY_LINK[kind], linkKind: kind, sourceId: S, targetId: T }`, plus two edges `S -> connector` and `connector -> T` (same `kind` and `state` as the old edge; edge ids `<source>--<kind>--<target>` stay unique). A link emitted twice (shared Investigation/proposal nodes) stays de-duplicated (same connector id). Node `title` for connectors comes from the existing `TRAIL_NODE_TITLES` map (add a `connector` entry).

**Focus walk (UI):** `trail_focus_path.ts` must keep its exact semantics by treating connectors as transparent: add a helper `collapseConnectors(trail)` returning the links as the old `{source, target, kind, state}` list (connector pairs folded), run the existing walk on it, and make the highlighted set include each connector node on a highlighted link (a connector is highlighted iff both its neighbours are on the path and the link is on the path). Keep the `groupId`/`proposalId`/`rootProposalId` contract.

- [ ] **Step 1: Failing tests (server).** In `build_trail.test.ts` add a test helper `linksOf(trail)` that folds connector pairs back into `{source, kind, target, state}` and re-express the topology assertions through it (the existing topology tests keep their meaning; update expected node-type sequences where they list nodes). New tests: `'every link is a connector between its two nodes'` (for each fixture: every edge has a connector at exactly one end; every connector has exactly one incoming and one outgoing edge; no edge connects two non-connector nodes); `'connectorKind follows the link kind mapping'` (all seven kinds, table-driven); `'a skipped link is a skipped connector with skipped edges'`; `'a pending link is an in_progress connector'`; `'connector ids are unique and a shared link yields one connector'` (the forked fixture); `'node and edge ids are unique and every edge endpoint exists'` (existing, still green); the focus-path linearity test (existing) still passes through connectors.
- [ ] **Step 2: Failing tests (common).** `trail_types.test.ts`: `'maps every link kind to a connector kind'` (exact mapping, and covers every `TrailEdgeKind` value), `'lists the four connector kinds'`.
- [ ] **Step 3: Run** each changed test file (one jest call per file): FAIL for the expected reasons.
- [ ] **Step 4: Implement** the common types and exports, then the builder change (one internal `addLink(source, target, kind, state)` helper replacing the direct edge creation; read how `addEdge` is used and keep the order of node emission deterministic), then the UI adaptation. Update every fixture/test that listed nodes or edges.
- [ ] **Step 5: UI tests.** `trail_view_model.test.ts` / `trail_focus_path` tests: `'the focus path highlights the connectors on its links'`, `'connectors of other groups are not highlighted'`, `'toCanvas keeps connector nodes and edges in the canvas data'`; a node card test that a `connector` node renders without throwing (generic fallback).
- [ ] **Step 6: Guard mutation checks (required):** (a) make the walk ignore connectors (treat them as ordinary nodes) and confirm the focus-path tests fail; (b) make the builder skip the connector for the `opened` link and confirm the `'every link is a connector'` test fails; restore byte-identically (sha checks).
- [ ] **Step 7: Run** all covering tests (common trail types, build_trail, resolve_trail, find_batch_for_alert, trail routes if touched, trail_view_model, trail_focus_path/trail_graph/trail_node_card/trail_alert_group_card/trail_flyout/trails_page), eslint on touched files, type checks for `kbn-alertzero-common` and `alertzero`. Verify live (read-only) that `GET <base>/internal/alertzero/trails/batch/7138367b-b5b2-4e98-ad0f-b6a59f114dae` now returns connector nodes (8 original nodes + 7 connectors for the proposal trail: list the node types in order).

### Task 15: Connector pill, arrows and layout in the graph

**Files:** `x-pack/solutions/security/packages/kbn-alertzero-graph/src/{types.ts,default_edge.tsx,graph_canvas.tsx,layout_graph.ts}` (+ tests), `public/pages/trails/graph/{trail_connector_node.tsx (new), trail_graph.tsx, trail_view_model.ts}` (+ tests), `pages/trails/translations.ts`.

**Behaviour:**
- `@kbn/alertzero-graph` (additive): `CanvasEdge` gains optional `showArrow?: boolean` (default true, so existing behaviour holds); `default_edge.tsx` renders the arrowhead only when `showArrow !== false`; `GraphCanvas`/`layoutGraph` accept an optional `rankSeparation?: number` (default unchanged) used by the trails graph with 60.
- `toCanvas` sets `showArrow: false` on every edge whose TARGET is a connector (arrowhead only on `connector -> node` edges), as in the cloud graph.
- `trail_connector_node.tsx`: the pill (220 px wide, 26 px tall pill inside a 72 px layout box, as in the constants above) with: a rounded badge holding the connector kind icon, the connector's label as truncated text, and a status treatment (`in_progress` pulses like the pending ring but only the pill border; `skipped` dashed border; `completed` solid). Label text per link kind (i18n, `xpack.alertzero.trails.graph.connector.*`), derived from the connector's `linkKind` and its neighbours' details (looked up by `sourceId`/`targetId` in the trail): `triaged_in` "Triaged by run"; `reviewed_by` "Reviewed by run"; `classified_as` "Classified: <verdict label>" plus the confidence range when defined ("0.96", or "0.57–0.96"); `evaluated` "Evaluated vs floor <floor>" when the floor is defined, else "Evaluated"; `recorded_in` "Recorded in Investigation"; `opened` "Proposed"; `resulted_in` "Resulted in". Unknown values render raw, never crash. Accessible name for the pill = its label; no click behaviour (non-interactive).
- `getTrailNodeSize`: connector size is `{ width: 220, height: 72 }`, a pure function of node data.
- Register the pill in the module-scope `NODE_TYPES` as `connector`.
- Edge labels are not rendered (as in the cloud graph).

**Tests (RED first):** graph package: `'an edge with showArrow false has no arrowhead'`, `'rankSeparation changes the horizontal distance between ranks'`, default unchanged; plugin: each connector label (table-driven over the seven link kinds, incl. the confidence range and floor-undefined variants), `'toCanvas hides the arrow on edges that end at a connector'`, `'a connector node has size 220x72 regardless of its details'`, the pill's status classes/attributes (dashed for skipped, `data-status`), `'an unknown link kind renders its raw value'`. Guard mutation checks: remove the `showArrow` guard; make the connector size depend on its label length: tests fail; restore byte-identically.

### Task 16: Node cards in the entity-graph style, icons and colors, origin ring, pending ring

**Files:** `public/pages/trails/graph/{trail_node_frame.tsx, trail_node_card.tsx, trail_alert_group_card.tsx, trail_node_content.ts, trail_view_model.ts, trail_node_style.ts (new: icon/color map)}` (+ tests), `translations.ts`.

**Behaviour:**
- `trail_node_frame.tsx` reproduces the entity card structure: 300 px wide, radius 12, thin `borderBasePlain` border, `backgroundBasePlain`, `overflow: hidden`; header 60 px (`padding: 0 12px`, `gap: 8px`) with the 40x40 icon box (radius 12; background = the type color's `backgroundLight<Color>` token, icon colored with the `<color>` token, `EuiIcon size="m"`), then name (`EuiText xs`, bold, truncated) and subtitle (`EuiText xs` subdued: the status label or the key detail); status badge on the right; a details grid under a top border (2 columns, cells `padding: size.m`, `gap: size.xxs`, label `<strong>` xs, value xs, em dash for empty) with the node's key facts (batch: status, duration, floor, autonomy; Investigation: status, alerts; proposal: status, category, confidence, expiry; review: status; outcome: alerts; alerts: rule, severities, earlier attempts). Keep `data-test-subj="trailNode-<type>"`, `data-highlighted`, `aria-current`, the unavailable reason and the link behaviour that exist today.
- Group cards (classification, triage_decision) keep their alert rows and popover but adopt the same frame; grouped (alertCount > 1) cards render the stacked ghost behind the card (same geometry as the entity card's `StackedCard`: 300x60, `bottom: -8px`, `scale(0.95)`, `z-index: -1`). Sizes stay a pure function of node data (`getTrailNodeSize`: header 60 + details rows; group cards `min(alertCount, 5)` rows as before); update the constants and keep the purity test.
- `trail_node_style.ts` holds the icon/color table above (a pure function `getNodeStyle(node): { icon: string; color: 'primary'|'success'|'warning'|'danger'|'accent'|'subdued' }` with unknown values falling back to subdued + `questionInCircle`); verify each icon exists in EUI in this repo (check `@elastic/eui` icon types / existing usage in the repo); replace any that do not exist with the closest existing one and say so.
- **Origin ring:** on the `alerts` node only, an `aria-hidden` sibling of the card with exactly the cloud graph's styles (see Global Constraints); `data-test-subj="trailNode-origin-ring"`. Always shown on the alerts node.
- **Pending ring:** on every node with `status` `in_progress` or `pending_creation` (not connectors), the same ring geometry in `warning` (`euiTheme.colors.warning`) and the opacity pulse (`keyframes`, 1 -> 0.3 -> 1 over 1.2 s, infinite, ease-in-out) inside `euiCanAnimate`; outside of it (reduced motion) the ring is static. `data-test-subj="trailNode-pending-ring"`. A node that is both highlighted on the focus path and pending keeps both treatments.
- The focus-path highlight keeps working (its styling may move into the new frame; keep `data-highlighted="true"`).

**Tests (RED first):** table-driven `getNodeStyle` for every node type and the verdict/outcome variants; frame structure (header, icon box, detail cells with em dash for undefined); origin ring present on `alerts` and absent on others; pending ring present for `in_progress` and `pending_creation`, absent for `completed`/`unavailable`/connectors; the pending animation exists only under `euiCanAnimate` (assert the generated CSS contains the keyframes within the media query for no-preference and that a reduced-motion render has no `animation` property: use the Emotion serializer or the computed style approach other tests in the plugin use; if not testable, assert the style object/function directly); stacked ghost present only for alertCount > 1; sizes pure. Guard mutation checks: remove the origin condition (ring on every node); remove the `euiCanAnimate` wrapper: tests fail; restore byte-identically.

### Task 17: Docs, validation and live check

- [ ] Update `x-pack/solutions/security/plugins/alertzero/README.md` Trails section (connector nodes and their four kinds, the new node look, origin and pending rings) and the design doc's Revision 3 addendum if the implementation differs (it is the source of truth for the final model).
- [ ] Run the full validation: `node scripts/i18n_check` scoped, type checks (alertzero, kbn-alertzero-common, kbn-alertzero-graph), eslint on every changed file, every new/changed jest file, the Scout trails API spec against a live stack only if the node/edge shape touched an assertion (otherwise skip and say so), `git diff --stat -- x-pack/solutions/security/packages/kbn-cloud-security-posture` empty.
- [ ] Live check (read-only): the two trails on the dev stack return connector nodes; then the user checks the page.
