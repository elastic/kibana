# Discover

Selectors below were resolved against a running Discover. Grep is not enough: `discover-main-app`, `sidebarPanel`, `mainPanel` and `toolBarTotalDocsText` all appear in the source but belong to tests and mocks, and none of them exists on a real page. Confirm any selector you add here the same way.

## Sub-features

ES|QL mode and data-view mode, which change what the query bar accepts. Tabs, each with independent state. The time range. The documents grid, the histogram and the field list, all of which re-fetch together.

## How to get to it

`/app/discover`. State lives in the URL, so navigation reproduces a state exactly:

- `_g` holds global state: `time:(from:…,to:…)`, `refreshInterval`, pinned filters. Shared with other apps.
- `_a` holds app state: `query:(esql:'…')`, `dataSource:(type:esql)`, `filters`, `sort`, `interval`.
- `_tab` holds the active tab id.

```
/app/discover#/?_g=(time:(from:'2026-01-01T00:00:00.000Z',to:'2026-01-02T00:00:00.000Z'))&_a=(dataSource:(type:esql),query:(esql:'FROM my_index'))
```

Date math works in `_g` wherever an instant does, so `from:now-15m` is valid.

## Driving it

| Handle | Resolves to |
| --- | --- |
| `discoverQueryHits` | The result count, as text |
| `discoverDocTable` | The results table |
| `euiDataGridBody` | The grid body inside it |
| `unifiedHistogramChart` | The histogram |
| `ESQLEditor` | The query editor, text prefixed by the line number |

If the page registers Discover tools, prefer them: they return a target token plus mode, query text, time range and fetch status in one call, and they wait out their own re-fetch. List them first, and take the tool object from `getTools()` rather than passing a name.

The oracle for anything the grid shows is Elasticsearch itself. Run the same ES|QL through `POST /_query` with the same time range and compare counts, rather than reading numbers off the screen.

## Gotchas

- **The tab id appears after mount.** Navigating without `_tab` makes Discover append one, so the URL you read immediately after navigation is not final. Poll until it stops changing before treating it as state.
- **A re-fetch supersedes the one before it.** Two changes in quick succession leave the first request cancelled, and its completion still arrives. Wait for the fetch belonging to your own change, not for the next completion.
- **Opening a tab triggers its own initial fetch.** A query issued immediately after can be superseded by it.
- **ES|QL errors surface in the editor and in a callout, not in the console.** A page with no console errors can still be showing a failed query.
- **`200 documents processed` next to the editor is not the result count.** It reports what the query scanned. Read `discoverQueryHits` for the count.
