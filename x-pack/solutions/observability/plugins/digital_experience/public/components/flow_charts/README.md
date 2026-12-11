# flow_charts

Two charts that take plain data and know nothing about what the data is:

- `FunnelChart`: ordered stages that narrow, shown as bars with the loss between stages.
- `FlowChart`: a weighted flow between nodes in columns (a Sankey-like diagram), drawn with `@xyflow/react`.

Import only from `index.ts`.

## Props contract

### FunnelChart

| Prop | Type | Meaning |
|------|------|---------|
| `stages` | `{ id, label, value }[]` | Ordered stages; each is compared with the first and the previous one |
| `onStageClick?` | `(stageId) => void` | Click, Enter or Space on a stage |
| `renderStageActions?` | `(stage: FunnelStageMetrics) => ReactNode` | Content beside a stage; receives its figures (`index`, `shareOfFirst`, `conversionFromPrevious`, `dropOff`, `dropOffShare`) |
| `formatValue?`, `formatPercent?` | `(number) => string` | Count and share (0 to 1) formatting; locale defaults |

Every stage is keyboard focusable and has an `aria-label` with its figures.

### FlowChart

| Prop | Type | Meaning |
|------|------|---------|
| `nodes` | `{ id, label, column, value, kind? }[]` | `column` from 0; `value` sets the height; `kind` is `default`, `other` (what is not shown separately) or `exit` (where the flow ends) |
| `links` | `{ source, target, value }[]` | Many to many, between any columns; `value` sets the ribbon thickness. Links to unknown nodes or with no value are ignored |
| `onNodeClick?` | `(nodeId) => void` | Click, Enter or Space on a node |
| `columnLabels?` | `string[]` | Titles above the columns |
| `showMiniMap?`, `height?` | | Minimap; chart height in pixels |
| `aria-label` | `string` | Accessible name of the chart (required) |
| `formatValue?`, `formatPercent?` | | As above |

Nodes carry their label and figures on the box, never on the ribbons. Pan and zoom come from the canvas (buttons and drag; the mouse wheel scrolls the page).

## Boundary rule

The module imports only React, EUI, `@kbn/i18n`, `@xyflow/react` and its own files. It must not import from the rest of the plugin (routes, hooks, labels, types, formatters, sessions, Elasticsearch shapes). The callers map their data to the props above and pass formatters and callbacks in.

Anything that replaces or extracts the module must keep:

- the exported names and the props above, with the same meaning of `column`, `value`, `kind` and the callbacks;
- keyboard focus and activation (Enter, Space) on stages and nodes, and the aria labels;
- the pure `computeStageMetrics` and `layoutFlow` behaviour covered by their tests, as the reference for what the figures and positions mean.

## Extracting into a package

1. Move the directory to a package (for example `@kbn/flow-charts`), export the public API from the package `index.ts`.
2. Add `@xyflow/react`, `@elastic/eui` and `@kbn/i18n` as package dependencies; the `xpack.digitalExperience.flowCharts.*` i18n ids move to the package's namespace.
3. Replace the plugin's imports of `../../components/flow_charts` with the package. Nothing else in the plugin changes.
