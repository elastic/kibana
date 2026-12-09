# Vega

Dashboard supports a dedicated by-value `vega` panel. Its stored config holds a `spec` string
(JSON or HJSON); title, time range, drilldown, panel `query`, and panel `filters` fields are
optional. The string is preserved exactly, so comments and formatting round-trip.

The panel query and filters are combined with the dashboard's query and filters. Like the
dashboard's own search, they only reach the data sources that ask for it: Elasticsearch and ES|QL
data sources with `%context%: true`, and Elasticsearch data sources with the
`%dashboard_context-*%` placeholders. A data source that sends its own `body.query` without `%context%` ignores them. Data views
referenced by panel filters are stored as saved object references, so they follow the dashboard
through export, import, and copy to space.

Add or edit a panel from Dashboard's **Add panel** menu. Editing does not run the spec's queries as
you type: **Run preview** renders the current spec on the panel, **Apply and close** commits it to the
dashboard, and any other close — Cancel or Esc — reverts, removing a new panel or restoring an
existing panel's prior spec. Clicking outside the editor does not close it, so a stray click cannot
discard unsaved edits.

`visTypeVega` registers a server embeddable schema for `type: vega`, so Dashboard's public REST API
and generated OpenAPI include `vega` and validate its config.

## Legacy Vega panel replacement

The `vega.legacyPanelReplacement` feature flag (off by default) replaces by-value legacy Vega
visualization panels (`legacy_vis` panels with a `vega` `savedVis`) with `vega` panels when a
dashboard is read, through the public REST API and the Dashboard app. The stored dashboard is not
changed.

- Specs that parse as a JSON object become `{ format: 'json', value }`; any other spec is kept as
  text with `{ format: 'hjson', value }`.
- The visualization's query and filters become the panel `query` and `filters`.
- The panel title and description fall back to the visualization's, so the rendered title does not
  change.
- By-reference legacy Vega panels stay `legacy_vis` when a dashboard is read. The Dashboard app
  replaces them when it loads a dashboard, see below.
- A panel over the `vega` limits (an HJSON spec over 1,000,000 characters, or more than 100 filters)
  stays `legacy_vis`, and Kibana logs a warning naming the exceeded limit. The dashboard validates
  each replacement on read and drops a panel that fails, so replacing it would lose the panel.
- A filter that cannot be converted, or a query stored as Elasticsearch DSL, is dropped with a
  warning log, as other panel types drop filters they cannot convert.
- A panel with no spec cannot render, so the dashboard drops it with a `dropped_panel` warning.

### By-reference legacy Vega panels

With the flag on, the Dashboard app replaces each by-reference legacy Vega panel with a `vega` panel
that references the legacy Vega visualization by `legacy_ref_id` when it loads a dashboard. The panel
renders the visualization's content from `GET /internal/vega/legacy_visualization/{id}`.

- The `legacy_vis` embeddable definition's `getReplacementPanel` asks
  `POST /internal/visualizations/legacy_panel_replacement`, which runs the by-reference replacement
  that Vega registers with `visualizations.registerLegacyPanelReplacement`. The panel title,
  description, hidden title, time range and drilldowns are kept unchanged.
- The replacement is both the loaded and the last saved state, so loading doesn't create unsaved
  changes.
- Content over the limits is replaced, unlike by-value panels: the panel only references the legacy
  Vega visualization, so it passes validation. A visualization without a spec stays `legacy_vis`.
  Kibana logs each decision through the `legacyPanelReplacement` loggers: a replaced panel at debug
  level, a replaced panel over the limits as a warning naming the exceeded limit, and a panel that
  stays `legacy_vis` with the reason. The conversion warnings of
  `GET /internal/vega/legacy_visualization/{id}` use the same logger.
- Saving the dashboard stores the panel as it was stored, a by-reference `legacy_vis` panel, with its
  current title, description, hidden title, time range and drilldowns, through the `vega` embeddable
  definition's `getPanelToSave`. The legacy `uiState` is stored again unchanged, though Vega ignores
  it. The panel uses the shared legacy-reference helpers, see the Visualizations README.
- `legacy_ref_id` exists only in the browser. The `vega` panel schema rejects a stored panel with it.

Editing a `vega` panel that references a legacy Vega visualization opens the Vega editor, filled in
with the visualization's title, description, spec, query and filters. Nothing tells the user it is
a legacy Vega visualization. Save writes the edit back through
`PUT /internal/vega/legacy_visualization/{id}`:

- The route runs with the user's saved objects client, so Save is disabled, as for a read-only Vega
  library item, without permission to save visualizations. It validates the body with the Vega
  library item schema (without tags), so the `vega` limits apply. It is not found with the flag
  off, and for a missing visualization or one that isn't Vega.
- It replaces the title, description, `params.spec` (HJSON as text, JSON serialised to text), and
  the query and filters of the search source, whose filter data view references are extracted again.
  It keeps everything else, such as `uiStateJSON`, `savedSearchId` and tag references.
- Last write wins, as in the legacy Visualize editor: there is no version check.
- Content the editor drops on read (a DSL query, a filter that can't be converted) is removed.
- Content over the `vega` limits opens and renders, but Save and Save as new stay disabled, and a
  callout names the exceeded limit, until it is within the limits. Every Vega editor (library item,
  by-value panel, legacy-referencing panel) checks the same limits, with the shared constants.
- The panel stays legacy-referencing and shows the saved content. Its title, time range and
  drilldowns don't change, and every dashboard that references the visualization shows the edit.

Save as new creates a Vega library item with a new id, prefilled with the legacy title, and switches
only that panel to a by-reference `vega` panel (`ref_id`) that keeps its title, description, hidden
title setting, time range and drilldowns. The legacy Vega visualization and the other panels that
show it don't change. It needs permission to create Vega library items, not to write
`visualization` objects; without the latter, Save is shown disabled beside it. (Today the Visualize
feature grants both together.) Save as new and unlink are the only ways a legacy-referencing panel
converts.

The Visualize library lists legacy Vega visualizations under the Vega type, the same as Vega library
items. Opening one opens the same editor, and Save updates it the same way. Save as new creates a
Vega library item and keeps editing it; the legacy entry stays listed and can still be deleted.
