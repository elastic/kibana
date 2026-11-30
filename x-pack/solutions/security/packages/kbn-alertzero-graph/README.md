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
| `nodes` | `CanvasNode[]`: `{ id, type, data }`. `type` selects the component in `nodeTypes`. |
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
| `highlightedNodeIds` | Marks nodes with `data-highlighted="true"`, draws edges between two highlighted nodes in the primary color and enables the "center" control. |
| `children` | Extra React Flow children (panels, etc.). |
| `data-test-subj` | Defaults to `alertzeroGraphCanvas`. |

The view is fitted when the canvas mounts and whenever the set of node ids changes. By default the fit covers every
node. With `initialFitNodeIds` and/or `initialMaxZoom` only that INITIAL fit changes: it is centered on the given
nodes at no more than the given zoom (React Flow `fitView` options `nodes` and `maxZoom`). The "fit view" control
always fits every node, and the "center" control keeps centering on `highlightedNodeIds`.

`layoutGraph(nodes, edges, { getNodeSize, direction, rankSeparation })` is exported separately. It returns the nodes
with a top-left `position` derived from the node CENTER snapped to the 8 px grid: the nodes of one rank share a
center x, and the nodes of a straight chain share one center y however different their sizes are, so edges between
them stay horizontal. A node with an odd size gets a half-pixel top-left, which keeps its center on the line.

## Relationship to the cloud graph

The generic parts here (edge, arrow markers, controls, minimap, layout) were lifted from
`@kbn/cloud-security-posture-graph`. That package is **not** migrated onto this canvas yet and is untouched, so
some canvas code is duplicated until that follow-up lands.
