# Visualizations

The Visualizations plugin registers the visualization saved object type, the `legacy_vis` embeddable,
and the vis type registries that the individual `vis_types` plugins add to.

## Opening a vis type's own editor from a panel

By default, Edit on a `legacy_vis` panel opens the Visualize app. A vis type can open its own editor
instead by defining `openPanelEditor` on its `VisTypeDefinition`:

```ts
visualizations.createBaseVisualization({
  name: 'my_vis_type',
  // ...
  openPanelEditor: async ({ vis, savedObjectId, uuid, parentApi, panelSettings, reloadSavedObject }) => {
    if (!canOpenMyEditor(parentApi)) return false;
    openMyEditor({ vis, savedObjectId, onSaved: reloadSavedObject });
    return true;
  },
});
```

- `savedObjectId` is set for a by-reference panel and `undefined` for a by-value panel.
- `panelSettings` holds the panel-level `title`, `description`, `hide_title`, `hide_border`,
  `time_range`, and `drilldowns`, for a replacement panel to keep.
- `reloadSavedObject` makes a by-reference panel re-read its visualization saved object, for
  example after the editor saved it.
- Resolve `true` when the editor handled Edit. Resolve `false` to open the Visualize app, as when
  the member isn't defined.

The member only changes what Edit does. Whether Edit is offered (`isEditingEnabled`) is unchanged.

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
panels (`savedObjectId`) are not replaced and stay `legacy_vis`.

Vega (`vega` → `vega`) is the first handler. Markdown and the legacy Maps vis types (`tile_map`,
`region_map`) are expected to follow.
