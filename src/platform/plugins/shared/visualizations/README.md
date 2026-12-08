# Visualizations

The Visualizations plugin registers the visualization saved object type, the `legacy_vis` embeddable,
and the vis type registries that the individual `vis_types` plugins add to.

## Legacy panel replacements (server)

Dashboards can return a by-value `legacy_vis` panel as a newer, supported panel type when the
dashboard is read. The stored dashboard saved object is not changed.

A vis type plugin registers a handler during server `setup`:

```ts
visualizations.registerLegacyPanelReplacement('my_vis_type', {
  to: 'my_panel_type',
  replace: ({ savedVis, panelConfig }) => toMyPanelConfig(savedVis, panelConfig),
});
```

- `savedVis` is the panel's `SerializedVis`, with its references already injected.
- `panelConfig` holds the panel-level `title`, `description`, `hide_title`, `hide_border`,
  `time_range`, and `drilldowns`.
- Return the config for the `to` panel type, or `undefined` to leave the panel as `legacy_vis`.
  Throwing drops the panel with a `dropped_panel` warning.
- Only one handler can be registered per vis type.

The Visualizations plugin sets `getReplacementPanel` on its `legacy_vis` embeddable server
definition and passes each by-value panel to the handler for its `savedVis.type`. By-reference
panels (`savedObjectId`) are not replaced when a dashboard is read; the Dashboard app replaces them
when it loads a dashboard, see below.

Vega (`vega` → `vega`) is the first handler. Markdown and the legacy Maps vis types (`tile_map`,
`region_map`) are expected to follow.

## By-reference legacy panel replacements

A handler can also replace by-reference `legacy_vis` panels with `replaceByReference`:

```ts
visualizations.registerLegacyPanelReplacement('my_vis_type', {
  to: 'my_panel_type',
  replace: ({ savedVis, panelConfig }) => toMyPanelConfig(savedVis, panelConfig),
  replaceByReference: ({ savedObjectId, savedVis, panelConfig }) =>
    canReplace(savedVis) ? toLegacyReferenceState(savedObjectId, panelConfig) : undefined,
});
```

- `savedObjectId` is the id of the visualization the panel references, and `savedVis` is that
  visualization, read with the user's permissions.
- `panelConfig` holds the panel-level `title`, `description`, `hide_title`, `hide_border`,
  `time_range`, `drilldowns` and `uiState`.
- Return the config for the `to` panel type, or `undefined` to keep the panel `legacy_vis`.
  Throwing keeps the panel too, with a warning log.
- The replacement panel is never stored, so the `to` panel type's public embeddable definition must
  store it as the original `legacy_vis` panel with `getPanelToSave` (see the Embeddable README).

`@kbn/visualizations-plugin/common/utils` provides this round trip for a **legacy-referencing panel**: a
panel of the `to` type that renders the legacy visualization by its id.

- `toLegacyReferenceState(savedObjectId, panelConfig)` returns the panel settings with
  `legacy_ref_id`, and the legacy `uiState` unchanged as `legacy_ui_state`.
- `getLegacyReferencePanelToSave` is a ready `getPanelToSave`: it stores a legacy-referencing panel
  as the `legacy_vis` panel, with its current panel settings and its `uiState`, and other panels
  unchanged.
- `LegacyReferenceState<PanelSettings>` types the panel config, and `isLegacyReferenceState` tells
  it from the type's stored configs. The `to` panel must keep `legacy_ref_id` and
  `legacy_ui_state` when it serializes, and render from the legacy visualization.

When the Dashboard app loads a dashboard, the `legacy_vis` public embeddable definition's
`getReplacementPanel` sends each by-reference panel's config to
`POST /internal/visualizations/legacy_panel_replacement`. The route reads the visualization, runs
the `replaceByReference` handler for its vis type, and responds with `{ replacementPanel: { type,
config } }`, or `{}` to keep the panel. It logs a panel it keeps because no `replaceByReference`
handler is registered for the vis type at debug level, through the `legacyPanelReplacement` logger.

The browser sends panels to the route only while a replacement gate is open. A vis type plugin
registers its gate, such as its feature flag, in its public `setup`:

```ts
visualizations.registerLegacyPanelReplacementGate(() => this.isMyReplacementEnabled);
```

A gate is a synchronous predicate. Panels are sent when any gate returns `true`.

## Listing legacy visualizations with a newer type

A vis type alias can list `visualization` saved objects of some vis types as legacy entries of its
own type in the Visualize library, with the `legacy` member of its `visualizations` app extension:

```ts
appExtensions: {
  visualizations: {
    // ...
    legacy: {
      visTypes: ['my_vis_type'],
      toListItem: (savedObject) => ({ ...myListItem(savedObject), isLegacy: true }),
    },
  },
},
```

- `toListItem` returns the list item, or `undefined` to list the saved object as a regular
  visualization, for example while a feature flag is off.
- `isLegacy: true` shows a "Legacy" badge next to the type.
- Keep `savedObjectType: 'visualization'`, so editing details and deleting act on the legacy saved
  object. An `editor: { onEdit }` opens the newer editor; the listing reloads when `onEdit` resolves.
