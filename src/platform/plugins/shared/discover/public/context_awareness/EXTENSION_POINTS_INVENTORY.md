# Discover extension points — quick reference

A concise, non-technical map of the Discover Profile extension points (what they change, when to use them, and what they return).

**Source types:** [`types.ts`](./types.ts)

## How to use this guide

- **"Changes"** = where the extension shows up in the UI or behavior.
- **"Use when"** = typical business scenario.
- **"Returns"** = what your implementation must return (shape/type).

---

## Default app state — `getDefaultAppState`

**Changes:** Initial columns, row height, breakdown field, chart visibility, table visibility.

**Use when:** Preconfigure defaults per team/use case.

**Returns:** `{ columns?, rowHeight?, breakdownField?, hideChart?, hideTable?, hideSidebar? }`

To show the Summary column alongside selected fields by default, include `{ name: '_source' }` in `columns` (omit `width` for auto-width), typically last:

```ts
columns: [
  { name: dataView.timeFieldName, width: 212 },
  { name: 'log.level', width: 150 },
  { name: '_source' }, // Summary
],
```

`_source` is always treated as a valid profile column. Users can still pin Summary from the Columns popover.

**Screenshot:**
![Default app state example](./docs/extension_points/get_default_app_state.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_default_app_state.ts)
- [Security data source profile](profile_providers/security/accessors/get_default_app_state.ts)

---

## Default ad‑hoc data views — `getDefaultAdHocDataViews`

**Changes:** Adds preset entries in the Data View picker (e.g., "All logs").

**Use when:** Onboarding; one‑click access to common sources.

**Returns:** `Array of DataViewSpec-like objects with stable id`

**Screenshot:**
![Default ad-hoc data views example](./docs/extension_points/get_default_ad_hoc_data_views.png)

**Implementation examples:**

- [Observability root profile](profile_providers/observability/observability_root_profile/accessors/get_default_ad_hoc_data_views.ts)
- [Classic nav root profile](profile_providers/common/classic_nav_root_profile/accessors/get_default_ad_hoc_data_views.ts)

---

## Default ES|QL query — `getDefaultEsqlQuery`

**Changes:** Initial ES|QL query when Discover starts in ES|QL mode.

**Use when:** Provide a solution-specific starting query for users entering Discover.

**Returns:** `{ query: string } | undefined`

**Implementation examples:**

- [Observability root profile](profile_providers/observability/observability_root_profile/accessors/get_default_esql_query.ts)
- [Example root profile](profile_providers/example/example_root_profile/profile.tsx)

---

## Chart

### Modify chart (Lens) — `getModifiedVisAttributes`

**Changes:** The chart's Lens attributes (type, metrics, styling).

**Use when:** Prefer a domain‑specific default visualization.

**Returns:** `TypedLensByValueInput['attributes']`

**Screenshot:**
![Modified vis attributes example](./docs/extension_points/get_modified_vis_attributes.png)

**Implementation examples:**

- [Metrics data source profile](profile_providers/common/metrics_data_source_profile/profile.ts)

---

### Histogram comparison — `getHistogramComparison`

**Changes:** Lets a table selection add one count series to the default document-count histogram.

**Use when:** A row should be compared with the histogram total. Profiles that replace the chart do not implement this.

**Returns:** A controller for the profile that owns the current query. `key$` exposes only the active comparison key for row headers. `getComparison$` takes Discover's scoped ES|QL executor and emits a chart comparison or `undefined` when there is no applicable selection. The profile keeps its row selection and toggle logic private.

**Table-to-main-view pattern:** The profile stores the selection in registered per-tab `Ui` state, never in the URL or saved session. It supplies the labels, document query, and count loader. Discover owns the comparison request adapter and resets it when the comparison changes or the chart unmounts. Discover calls `clearStaleSelection` when the chart query changes and `clear` when the histogram unmounts. Keep the comparison object stable while the selection is unchanged. Unified Histogram supplies the loaded chart's buckets, fetch parameters, and cancellation signal, so a refresh or a time or filter change recounts the same selection.

---

### Chart section configuration — `getChartSectionConfiguration`

**Changes:** Chart area UI and behavior (custom component/actions).

**Use when:** Add buttons like "Open in new tab" or swap chart section.

**Returns:** `ChartSectionConfiguration`

**Implementation examples:**

- [Metrics data source profile](profile_providers/common/metrics_data_source_profile/accessor/chart_section.tsx)
- [Traces data source profile](profile_providers/observability/traces_data_source_profile/accessors/get_chart_section_configuration.tsx)

---

## Data grid

### Cell renderers — `getCellRenderers`

**Changes:** Per‑field cell visuals (badges, formatting, links).

**Use when:** Make key fields readable/actionable at a glance.

**Returns:** `CustomCellRenderer` mapping (field name -> renderer)

**Screenshot:**
![Cell renderers example](./docs/extension_points/get_cell_renderers.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_cell_renderers.tsx)
- [Traces data source profile](profile_providers/observability/traces_data_source_profile/accessors/get_cell_renderers.tsx)
- [Patterns data source profile](profile_providers/common/patterns_data_source_profile/profile.ts)

---

### Row indicator — `getRowIndicatorProvider`

**Changes:** Row highlighting (e.g., red for errors).

**Use when:** Visually flag important records.

**Returns:** `UnifiedDataTableProps['getRowIndicator'] | undefined`

**Screenshot:**
![Row indicator example](./docs/extension_points/get_row_indicator_provider.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_row_indicator_provider.ts)

---

### Row leading controls — `getRowAdditionalLeadingControls`

**Changes:** Extra buttons at the start of each row.

**Use when:** Quick per‑row actions (open flyout, add filter).

**Returns:** `UnifiedDataTableProps['rowAdditionalLeadingControls'] | undefined`

**Screenshot:**
![Row leading controls example](./docs/extension_points/get_row_additional_leading_controls.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_row_additional_leading_controls.ts)

---

### Cascade row headers — `getCascadeRowHeaderConfiguration`

**Changes:** Adds actions before the existing group row menu and optionally emphasizes the row's sparkline.

**Use when:** A profile needs a group action in the cascade. Resolve the query, variables, data view and histogram availability once per cascade. Call `prev(params)` and preserve earlier profiles' actions.

**Returns:** A function of the row ID, column, value, viewport mode and active comparison key, or `undefined`. Both the actions and sparkline use this function. On mobile, only the built-in menu is shown, but the profile can still highlight a selected sparkline.

**Implementation example:** [Patterns data source profile](profile_providers/common/patterns_data_source_profile/histogram_comparison.tsx)

---

### Additional cell actions — `getAdditionalCellActions`

**Changes:** Extra actions in a cell's popover.

**Use when:** "Search for this value", "Open in investigation", etc.

**Returns:** `AdditionalCellAction[]` (`id`, `getDisplayName`, `getIconType`, `isCompatible?`, `execute`)

**Screenshot:**
![Additional cell actions example](./docs/extension_points/get_additional_cell_actions.png)

**Implementation examples:**

- See [types.ts](./types.ts) for the `AdditionalCellAction` interface definition

---

### Pagination — `getPaginationConfig`

**Changes:** How results load: `'singlePage' | 'multiPage' | 'infinite'`.

**Use when:** Infinite scroll for exploration; multi‑page for control.

**Returns:** `{ paginationMode }`

**Screenshot:**
![Pagination config example](./docs/extension_points/get_pagination_config.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_pagination_config.ts)

---

## Document viewer (flyout)

### Doc viewer — `getDocViewer`

**Changes:** Flyout title, custom header, custom footer, and tabs (add/modify).

**Use when:** Add "Related events", "Stack trace", "Analysis", custom header section, or sticky footer.

**Returns:** `{ title?, docViewsRegistry(prev) => DocViewsRegistry, renderHeader?(props) => ReactElement, renderFooter?(props) => ReactElement }`

**Screenshot:**
![Doc viewer example](./docs/extension_points/get_doc_viewer.png)

**Implementation examples:**

- [Log document profile](profile_providers/observability/log_document_profile/accessors/get_doc_viewer.tsx)
- [Traces document profile](profile_providers/observability/traces_document_profile/document_profile/accessors/doc_viewer.tsx)
- [Observability document profile](profile_providers/observability/observability_document_profile/document_profile/accessors/doc_viewer.tsx)
- [Observability root profile](profile_providers/observability/observability_root_profile/accessors/get_doc_viewer.tsx)
- [Example data source profile with custom header](profile_providers/example/example_data_source_profile/profile.tsx)

---

## Deep analysis

### Deep analysis playbook — `getDeepAnalysisPlaybook`

**Changes:** Shape-specific guidance attached to ES|QL query results for the Discover deep-analysis agent-builder flow.

**Use when:** Guide analysis for logs, traces, metrics, or another recognizable result shape.

**Returns:** `DeepAnalysisPlaybookExtension | undefined` (`shapeId`, `shapeLabel`, `characteristicFields`, `guidance`, `interestingSignals?`)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_deep_analysis_playbook.ts)
- [Traces data source profile](profile_providers/observability/traces_data_source_profile/accessors/get_deep_analysis_playbook.ts)
- [Metrics data source profile](profile_providers/common/metrics_data_source_profile/accessor/get_deep_analysis_playbook.ts)

---

## Top nav

### App menu — `getAppMenu`

**Changes:** Up to two custom top‑nav actions.

**Use when:** Export, open custom app, open new tab, alerting shortcuts.

**Returns:** `{ appMenuRegistry(prev) => AppMenuRegistry }` (params include `dataView`, `adHocDataViews`, `isEsqlMode`, `authorizedRuleTypeIds`)

**Screenshot:**
![App menu example](./docs/extension_points/get_app_menu.png)

**Implementation examples:**

- [Observability root profile](profile_providers/observability/observability_root_profile/accessors/get_app_menu.tsx)

---

## Columns

### Columns configuration — `getColumnsConfiguration`

**Changes:** Header labels, icons, and metadata for columns.

**Use when:** Rename headers, add icons, improve tooltips.

**Returns:** `CustomGridColumnsConfiguration`

The accessor receives the displayed column names, data source, and saved grid settings. Profiles can use response column types to supply default widths while preserving user settings and leaving a column flexible to fill the table.

The Patterns profile uses compact numeric widths while a flexible pattern is displayed. A numeric column using the compact profile default has no **Reset width** action. After the user resizes the column, **Reset width** restores automatic sizing rather than the compact default. The reset leaves an empty settings entry for that column, which opts it out of the profile's default width.

**Screenshot:**
![Columns configuration example](./docs/extension_points/get_columns_configuration.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_columns_configuration.tsx)
- [Traces data source profile](profile_providers/observability/traces_data_source_profile/accessors/get_columns_configuration.tsx)

---

## Field list

### Recommended fields — `getRecommendedFields`

**Changes:** "Recommended" section in the Field List.

**Use when:** Surface domain‑critical fields.

**Returns:** `{ recommendedFields: string[] }`

**Screenshot:**
![Recommended fields example](./docs/extension_points/get_recommended_fields.png)

**Implementation examples:**

- [Logs data source profile](profile_providers/observability/logs_data_source_profile/accessors/get_recommended_fields.ts)
