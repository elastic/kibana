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
- By-reference legacy Vega panels are not replaced and stay `legacy_vis`.
- A working panel that a `vega` panel cannot represent stays `legacy_vis`, and Kibana logs a warning
  with the reason: an HJSON spec over 1,000,000 characters, or more than 100 filters.
- A filter that cannot be converted, or a query stored as Elasticsearch DSL, is dropped with a
  warning log, as other panel types drop filters they cannot convert.
- A panel with no spec cannot render, so the dashboard drops it with a `dropped_panel` warning.

Editing a `vega` panel that references a legacy Vega visualization opens the Vega library editor,
filled in with the visualization's spec, query, filters and title, and a warning that saving creates
a new Vega visualization. Saving creates a Vega library item with a new id and links the panel to it,
keeping the panel's title, description, time range and drilldowns. Closing without saving leaves the
panel unchanged. The legacy Vega visualization is never changed.
