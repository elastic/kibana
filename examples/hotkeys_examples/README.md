# Hotkeys examples

An example plugin demonstrating the Kibana hotkeys service, `core.hotkeys`. See the
[Hotkeys service guide](../../src/core/packages/hotkeys/README.mdx) for the full documentation.

Run Kibana with examples (`yarn start --run-examples`), then open **Developer examples** and choose
**Hotkeys Service Examples**.

The app has a page per topic, and a cheat sheet in a push flyout (`Mod+Shift+/`) that lists everything
registered through `core.hotkeys.getRegistrations$()`. Keep it open while you move between pages to see
the registrations change.

| Page | Shows |
| --- | --- |
| Quick start | `register` and `handle.update`, with code for the API and for React |
| Scopes | A live picture of `global`, `app`, `context` and focus (`target`): where each lives, when it can fire, and the code that registers it. Selecting a box keeps every box around it active, as the service does, and the innermost one wins when they share keys. Select the notes flyout and press `Escape` (a context hotkey), or select the list and press `J` / `K` (a hotkey with a `target`); a switch makes them listen on the whole page. The plugin also registers a `global` hotkey (`Mod+Shift+G`) when it starts, so it fires in every app |
| Sequences | Sequences of keys and of chords, and the character-key flag |
| Typing | `ignoreInputs`, and which keys fire while typing |
| Gating | `enabled` through `handle.update`, and `preventDefault: 'always'` |

`public/hooks/use_hotkey.ts` is a small React hook that registers a hotkey while a component is mounted. It
is not part of core.

The scopes page (`public/panels/scopes/`) keeps one job per file: `scopes_data.ts` (copy and code strings),
`scopes_geometry.ts` (where the boxes are), `scopes_illustration.tsx` (draws the SVG),
`layer_hit_areas.tsx` (the HTML laid over it that takes focus), `use_scopes_explorer.ts` (the state),
`scope_hotkeys.tsx` (the hotkeys, registered by mounting) and `scopes_explorer.tsx` (wires them).

Labels in the example are plain strings so that they are easy to read. In a real plugin, translate
them with `@kbn/i18n`.
