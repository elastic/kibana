# @kbn/trace-latency-map

A latency map: time on X, request duration on a log scale on Y, one cell per (time bin, duration row).
Opacity is how many spans are in a cell, hue is how many of them failed. The user draws a region,
then moves or resizes it (pointer or keyboard), and the region becomes an ES|QL condition the host
uses: filter a table, rewrite a query, hand it to another tool. The component never navigates.

It is self-contained: data comes through an injected `runEsql` (or a host's `loader`, see
[Host-loaded data](#host-loaded-data)), and the package imports no APM, Discover or Lens code.

```tsx
<LatencyMap
  source={{ timeRange: { from, to }, filters: ['service.name == "checkout"'] }}
  runEsql={(query, { signal }) => runQuery(query, signal)}
  selection={selection}
  onSelectionCommit={(next, esqlCondition) => setSelection(next)}
/>
```

The map is controlled: keep the selection the commit gives and pass it back.

## How it reads the data

1. A statistics query (min, p90, p95, p99, max, count) sets the rows: 23 log-scale rows from the
   fastest span to the p99, plus one reserved row from the p99 to the slowest span, so a few slow
   outliers stay visible without squashing the body of the distribution.
2. A grid query counts spans and failed spans per (time column, row), binned in Elasticsearch.
3. Above 500,000 spans, failed spans and the slowest 5% are read exactly and the rest from a random
   sample, scaled up (`onStats` reports `sampled`).

Duration and outcome are normalized across classic APM, legacy APM and OTel in
`src/query/fields.ts`: the one place to change when the field matrix does. Durations are in
**nanoseconds** everywhere (`minDuration`, `maxDuration`, `DurationStats`): OTel's own unit, with
APM microseconds converted at the edge of the query.

## Host-loaded data

ES|QL cannot bin every kind of data: pre-aggregated duration histograms, such as APM's transaction
metrics, have no duration per document to put in a row. A host with such data renders
`HostLoadedLatencyMap`, the same map with a `loader` in place of `runEsql`, and loads the same two
steps from its own API:

```tsx
<HostLoadedLatencyMap
  source={{ timeRange: { from, to }, contextKey: JSON.stringify({ environment, kuery }) }}
  loader={{
    loadStats: (source, { signal }) => fetchStats(source.timeRange, signal),
    loadCells: (source, { timeGrid, rowEdges }, { signal }) =>
      fetchCells(source.timeRange, timeGrid, rowEdges, signal),
  }}
  timeResolutionMs={60_000}
  unit="traces"
  selection={selection}
  onSelectionCommit={(next) => setSelection(next)}
/>
```

- `loadStats` returns the `DurationStats` of the range, in nanoseconds. No spans means an empty map,
  and the cells are not asked for.
- `loadCells` is given the time columns (`fromMs`, `binMs`, `bins`, epoch-aligned) and the start of
  each duration row in nanoseconds, and returns the counts of the cells that have spans. The first
  row also takes anything faster than its start, the last anything slower.
- What the host reads beyond the time range (its own filters, its environment) goes into
  `source.contextKey`: the map loads again when the source changes, and caches by it. The cache is
  shared by all host-loaded maps, so the key must also name the data set the loader reads.
- `unit` only changes the labels of a host-loaded map, and `mapFilters` and `selectionCondition`
  are not accepted: the loader is given the source as passed. A host that switches `unit`, or
  filters the data, puts it in `contextKey`.
- `timeResolutionMs` is how finely the data tells time apart. Columns are a whole number of it
  wide, so a map of per-minute metrics never has a column of half a minute.
- Nothing is sampled, and there are no duration groups (`onFocusOperation`). Selections, the errors
  filter, the keyboard and the ES|QL condition of a selection work as in `LatencyMap`; a host that
  cannot run the condition uses the selection itself.

`LatencyMap` and its props are unchanged by this: a host that runs ES|QL passes `runEsql` as before.

## Interactions

By default the user can drag to select and, when the host passes `onCellClick`, click a cell. A host
that cannot act on one of them turns it off with `interactions`:

```tsx
<LatencyMap {...props} interactions={{ click: false }} />
```

| `interactions` | Drag | Click |
| --- | --- | --- |
| absent | selects | calls `onCellClick`, when passed |
| `{ click: false }` | selects | nothing |
| `{ drag: false }` | nothing | calls `onCellClick`, when passed |
| `{ drag: false, click: false }` | nothing | nothing |

- The keyboard follows: Shift + arrows is its drag, Enter on a cell its click. With both off the map
  takes no focus.
- With `drag` off nothing selects: the slowest shortcuts go, the duration groups are only labels,
  and a `selection` passed to the map is not shown. The errors filter stays.
- Hover and the cell tooltip stay in every mode. The tooltip's hint names only what is on.

## Selections

A committed selection is always a whole number of cells, so what is highlighted, what the tooltip
counts and what the condition selects are the same spans. `selectionToEsqlCondition` is exported for
hosts that restore a selection from the URL.

## Layout

- `src/query`, `src/selection/to_esql.ts`: React-free, so they can move to a common package.
- `src/geometry`, `src/selection/{gesture,keyboard}.ts`: pure pixel, cell and interaction logic.
- `src/hooks`, `src/components`: React.
- `src/components/latency_map.stories.tsx`: Storybook with a fake `runEsql` producing bimodal, moving, burst and outlier
  patterns, and a fake `loader` for the host-loaded stories. `node scripts/storybook trace_latency_map`.
