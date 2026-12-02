# @kbn/alertzero-graph

A generic, read-mostly graph canvas for the AlertZero trail view. It wraps React Flow with dagre layout and
knows nothing about alerts, entities or workflow runs: callers register one React component per node type and
tell the canvas how big each node is.

## Usage

```tsx
import { GraphCanvas } from '@kbn/alertzero-graph';
import type { CanvasEdge, CanvasNode } from '@kbn/alertzero-graph';

const nodeTypes = { alert: AlertCard, proposal: ProposalCard }; // keep referentially stable

<GraphCanvas
  nodes={nodes}
  edges={edges}
  nodeTypes={nodeTypes}
  getNodeSize={({ type }) => (type === 'alert' ? { width: 240, height: 96 } : { width: 240, height: 72 })}
  highlightedNodeIds={['alert-1']}
/>;
```

The canvas fills its parent, so give the parent a height. Node components receive the standard React Flow
`NodeProps` (`id`, `data`, ...). The canvas adds the connection handles and a wrapper carrying
`data-highlighted`, so node components render only their own content.

## Props (`GraphCanvasProps`)

| Prop | Description |
| --- | --- |
| `nodes` | `CanvasNode[]`: `{ id, type, data, asideOf? }`. `type` selects the component in `nodeTypes`. `asideOf` makes the node a side note of the node it names (see "Side notes" below). |
| `edges` | `CanvasEdge[]`: `{ id, source, target, label?, state?, showArrow? }`. `state` is `completed` (solid, default), `pending` (dotted) or `skipped` (dashed). `showArrow` (default `true`) draws the arrowhead at the target end; set it to `false` on edges that end at a node which is itself a connector, so the arrow appears only on the edge leaving it. Edges with an unknown endpoint are dropped. |
| `nodeTypes` | Map from node type to a `React.ComponentType<NodeProps>`. |
| `getNodeSize` | Size reserved for a node by the layout. |
| `direction` | `LR` (default) or `TB`. |
| `rankSeparation` | Optional space between ranks (columns in `LR`, rows in `TB`) used by the layout. Defaults to the package spacing (80 px). |
| `interactive` | Defaults to `true`. When `false` the canvas is a static view: no controls, minimap, panning, zooming or focus. |
| `isLocked` | Disables pan, zoom and node dragging while keeping nodes themselves interactive. |
| `showMinimap` | Shows a minimap (interactive canvases only). |
| `initialFitNodeIds` | Optional ids of the nodes the INITIAL view is centered on (on mount and whenever the set of node ids changes) instead of all nodes. Ids that are not in the graph are ignored; with none left the view fits every node. |
| `initialMaxZoom` | Optional highest zoom of the initial view: it never zooms in beyond it. The "fit view" control is not capped by it. |
| `focusTargets` | Optional `CanvasFocusTarget[]`: `{ id, label, nodeIds }`, the places the view can jump to. The first one is where the initial view is (pass its nodes as `initialFitNodeIds`). See "Focus targets" below. |
| `onPaneClick` | Optional callback for a click on the canvas background (not on a node, and not after a pan or drag). The canvas also takes the keyboard focus on that click when there is a focus cycle. |
| `highlightedNodeIds` | Marks nodes with `data-highlighted="true"`, draws edges between two highlighted nodes in the primary color and enables the "center" control. |
| `highlightedEdgeIds` | Optional edge ids to draw as a path: a thicker stroke in the primary color with a matching arrowhead, above the other edges; see "Path edges" below. Unset draws no path. |
| `children` | Extra React Flow children (panels, etc.). |
| `data-test-subj` | Defaults to `alertzeroGraphCanvas`. |

The view is fitted when the canvas mounts and whenever the set of node ids changes. By default the fit covers every
node. With `initialFitNodeIds` and/or `initialMaxZoom` only that INITIAL fit changes: it is centered on the given
nodes at no more than the given zoom (React Flow `fitView` options `nodes` and `maxZoom`). The "fit view" control
always fits every node, and the "center" control keeps centering on `highlightedNodeIds`.

## Focus targets

With `focusTargets` that have two or more entries with nodes in the graph (ids that are not in the graph are
ignored), the controls get a flag button and the canvas root becomes a keyboard stop (`tabIndex=0`,
`aria-keyshortcuts="Space"`). The button and the Space key fit the view to the next target, with the options of the
"fit view" control, and wrap around; the first jump goes to the second target, as the first one is where the initial
view is. Space works only while the canvas root itself has focus (a click on the background gives it focus): on a
node, a button or a link the key keeps its meaning. The tooltip names the next target, its position and the key
(`label, N of M (Space)`), and a polite live region announces each jump. The cycle starts over, without a jump, when
the ids of the targets change or the canvas fits its initial view again (the node ids or the initial fit change).
With fewer than two targets, or on a non-interactive canvas, there is no button, no tab stop and Space is left alone.

## Path edges

`highlightedEdgeIds={['edge-id', ...]}` draws the listed edges as a path, for a consumer that wants to show one
chain through the graph (the AlertZero trail does it for the pinned alert). A path edge is drawn by the same
`DefaultEdge` as every other edge, with a stronger variant: a 3px stroke (`PATH_EDGE_STROKE_WIDTH`) in the EUI
`primary` color, an arrowhead of the same color (its own marker, `alertzeroGraphArrow-path`) and
`data-edge-path="true"` on its path element. React Flow's `zIndex` puts it above the other edges
(`PATH_EDGE_Z_INDEX`), so an edge that crosses it never hides it. There is no animation.

- Only edges change: no node and no other edge is dimmed or restyled. A connector that is a node on the path is
  a node and is left as it is: list the edges on both sides of it to draw it as part of the path.
- Ids that are not in the graph are ignored; an unset or empty list draws no path, and the canvas looks exactly
  as it does without the prop.
- It is independent of `highlightedNodeIds` (the origin ring, `data-highlighted`, and the 2px primary edges
  between two highlighted nodes) and of `focusTargets`; on an edge that is both, the path look wins.
- It is a style change only: it is compared by value (a new array with the same ids does nothing), and changing
  it neither lays the graph out nor fits the view again.

## Side notes

A node with `asideOf: '<anchorId>'` is a side note: it takes no rank in the dagre layout and moves no other node.
It is centered on its anchor with its bottom edge `ASIDE_GAP` (40 px, exported) above the anchor's top edge; several
notes of one anchor stand side by side, and while a note overlaps another node all the notes of that anchor move up
together by `ASIDE_GAP`. The edge from the anchor (source) to the note (target) is drawn as a short dotted straight
line with no arrow, from the top of the anchor to the bottom of the note. `asideOf` is ignored when the anchor is
absent or itself a note: the node is then laid out like any other.

## Layout

`layoutGraph(nodes, edges, { getNodeSize, direction, rankSeparation })` is exported separately. It returns the nodes
with a top-left `position` derived from the node CENTER snapped to the 8 px grid: the nodes of one rank share a
center x, and the nodes of a straight chain share one center y however different their sizes are, so edges between
them stay horizontal. A node with an odd size gets a half-pixel top-left, which keeps its center on the line.

## Relationship to the cloud graph

The generic parts here (edge, arrow markers, controls, minimap, layout) were lifted from
`@kbn/cloud-security-posture-graph`. That package is **not** migrated onto this canvas yet and is untouched, so
some canvas code is duplicated until that follow-up lands.
