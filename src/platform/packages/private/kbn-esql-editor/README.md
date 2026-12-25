# @kbn/esql-editor

A Monaco-based editor for ES|QL queries: syntax highlighting, autocomplete, hover docs, inline validation, query history and starred queries. Language features come from [`@kbn/esql-language`](../../shared/esql/kbn-esql-language/README.md).

To render the editor, use the lazy wrappers exported by the `esql` plugin (`@kbn/esql/public`). They load this package on demand and provide the start services it needs; importing the component directly pulls it into your bundle. See the [plugin README](../../../plugins/shared/esql/README.md).

The default export is the editor component. All props are documented on `ESQLEditorProps` in [`src/types.ts`](src/types.ts), and the Storybook stories in `src/__stories__` show the main variants.

## Behavior

- `editorIsInline` is for apps that embed the editor outside the unified search bar, such as the inline editing flyout in dashboards. It renders a run button inside the editor unless `hideRunQueryButton` is set.
- The Recent and Starred query panels wrap the toolbar in narrow editors, keeping the query count, search field, and close button visible.
- Errors come from the consumer (`errors`, `warning`) and from client-side validation, merged when `mergeExternalMessages` is set.
- AI features share one gate, `useAiAvailability` in `src/hooks/`: the Visor's natural-language mode, comment-to-ES|QL with its ghost hints and its row in the keyboard shortcuts, Fix with AI, and the AI icon, tooltip and placeholder. It needs the inference plugin, an active Enterprise license, and `available: true` from `GET /internal/esql/ai_availability` (see the [server README](../../../plugins/shared/esql/server/README.md)). The route is asked only with a valid license, and its answer is kept for the page load. A failed request hides AI until the next editor mounts and asks again. Without AI the editor shows none of these, and the Visor stays in KQL mode with no mode toggle.
- Keyboard shortcuts are registered in `src/custom_editor_commands.ts`:

| Shortcut | Action |
| --- | --- |
| Cmd/Ctrl + Enter | Run query |
| Shift + Enter | Insert newline |
| Cmd/Ctrl + I | Prettify query |
| Cmd/Ctrl + J | Generate ES\|QL from a comment (only when AI is available, see above) |

## Source layout

| Path | Contents |
| --- | --- |
| `src/esql_editor.tsx` | The editor component |
| `src/hooks/` | Editor state: validation, callbacks for the language services, query actions, latency tracking |
| `src/editor_footer/` | Footer: errors and warnings, history and starred queries, keyboard shortcuts |
| `src/editor_menu/` | Editor menu and help popover |
| `src/documentation/` | ES\|QL quick reference: its sections and the flyout, shown with `@kbn/language-documentation`; the files in `generated/` come from `@kbn/esql-scripts` (`pnpm make:docs`) |
| `src/editor_visor/` | Quick search visor with natural-language input |
| `src/comment_to_esql/` | Generate ES\|QL from a `//` comment, and the review engine shared by all AI flows (`useReplaceReview`, `useReviewHost`); see its [README](src/comment_to_esql/README.md) |
| `src/suggest_fix/` | AI suggested fix for query errors |
| `src/resource_browser/` | Data source and field browser |
| `src/lookup_join/` | Lookup index creation and editing for `LOOKUP JOIN` |
| `src/save_as_view/` | Save a query as an ES\|QL view |
| `src/query_heat/` | Per-command heat shown from query profile data |
| `src/telemetry/` | Analytics events and the telemetry service |
| `src/editor_actions/` | The editor's actions (history, visor, run a query, ...), shared with the menu so that a standalone `ESQLMenu` can use them |
| `src/editor_messages.ts` | Parsing and filtering of errors and warnings, and the "no time field" warning |
| `src/custom_editor_commands.ts` | Monaco commands and keybindings of the editor |
| `src/restorable_state.ts` | State that survives remounting (history panel, resizable height) |
