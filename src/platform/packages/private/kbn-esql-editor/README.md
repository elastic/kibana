# @kbn/esql-editor

A Monaco-based editor for ES|QL queries: syntax highlighting, autocomplete, hover docs, inline validation, query history and starred queries. Language features come from [`@kbn/esql-language`](../../shared/esql/kbn-esql-language/README.md).

To render the editor, use the lazy wrappers exported by the `esql` plugin (`@kbn/esql/public`). They load this package on demand and provide the start services it needs; importing the component directly pulls it into your bundle. See the [plugin README](../../../plugins/shared/esql/README.md).

The default export is the editor component. All props are documented on `ESQLEditorProps` in [`src/types.ts`](src/types.ts), and the Storybook stories in `src/__stories__` show the main variants.

## Behavior

- `editorIsInline` is for apps that embed the editor outside the unified search bar, such as the inline editing flyout in dashboards. It renders a run button inside the editor unless `hideRunQueryButton` is set.
- Errors come from the consumer (`errors`, `warning`) and from client-side validation, merged when `mergeExternalMessages` is set.
- Keyboard shortcuts are registered in `src/custom_editor_commands.ts`:

| Shortcut | Action |
| --- | --- |
| Cmd/Ctrl + Enter | Run query |
| Shift + Enter | Insert newline |
| Cmd/Ctrl + Shift + Enter | Preview the rows after the step under the cursor (only with the `stepPreview` prop) |
| Cmd/Ctrl + I | Prettify query |
| Cmd/Ctrl + J | Generate ES\|QL from a comment (needs the inference plugin and an Enterprise license) |

## Step preview

A step preview shows the first rows of the query up to and including the step (top-level command) under the cursor. It only runs when the user asks for it, with the button in the gutter or the shortcut. The preview of the last step shows the first rows of the whole query, without running the query in the application. Commands inside `FORK` branches and subqueries are not steps.

It is off unless the application passes the `stepPreview` prop, which only Discover does. The application runs the preview and shows the rows: the editor calls `stepPreview.onPreview` with the steps, and highlights the step that comes back in `stepPreview.active`. The contract and the shared parts (query, banner, telemetry) are in [`@kbn/esql-browser`](../../shared/esql/kbn-esql-browser), so an application does not need to bundle the editor for them.

Editing the query marks the preview as out of date. It does not close it or run it again.

## Source layout

| Path | Contents |
| --- | --- |
| `src/esql_editor.tsx` | The editor component |
| `src/hooks/` | Editor state: validation, callbacks for the language services, query actions, latency tracking |
| `src/editor_footer/` | Footer: errors and warnings, history and starred queries, keyboard shortcuts |
| `src/editor_menu/` | Editor menu and help popover |
| `src/editor_visor/` | Quick search visor with natural-language input |
| `src/comment_to_esql/` | Generate ES\|QL from a `//` comment, and the review engine shared by all AI flows (`useReplaceReview`, `useReviewHost`); see its [README](src/comment_to_esql/README.md) |
| `src/suggest_fix/` | AI suggested fix for query errors |
| `src/resource_browser/` | Data source and field browser |
| `src/lookup_join/` | Lookup index creation and editing for `LOOKUP JOIN` |
| `src/save_as_view/` | Save a query as an ES\|QL view |
| `src/query_heat/` | Per-command heat shown from query profile data |
| `src/step_preview/` | Preview of the rows after a step: gutter button, highlight and first-time hint |
| `src/telemetry/` | Analytics events and the telemetry service |
| `src/editor_actions/` | The editor's actions (history, visor, run a query, ...), shared with the menu so that a standalone `ESQLMenu` can use them |
| `src/editor_messages.ts` | Parsing and filtering of errors and warnings, and the "no time field" warning |
| `src/custom_editor_commands.ts` | Monaco commands and keybindings of the editor |
| `src/restorable_state.ts` | State that survives remounting (history panel, resizable height) |
