# ES|QL editor package

## Where code goes

- `src/esql_editor.tsx` is already very large. A new feature gets its own `src/<feature>/` folder with its hooks, components and tests, and the editor only mounts it. Do not add state or effects to `esql_editor.tsx` for a feature that can live in its own folder.
- Language intelligence (validation, autocomplete, hover, signature help) comes from `@kbn/esql-language`. Do not reimplement it here. The editor connects to it through `src/hooks/use_esql_callbacks.ts`.
- State that must survive remounting uses `useRestorableState` (see `src/restorable_state.ts`).

## Services

The editor reads Kibana services with `useKibana<ESQLEditorDeps>()`. The `esql` plugin provides them in `public/create_editor.tsx`. For a new service, add it to `ESQLEditorDeps` in `src/types.ts` and to the plugin's start services. Do not import from the plugin: the package must not depend on it.

## Public API

- `index.ts` is the only entry point and stays small. Export something only when another module imports it. A symbol that only tests use stays unexported, or is exported from its own file for the test.
- Other plugins use the editor through the `esql` plugin's lazy wrappers, not by importing the component from here.

## Things that are easy to break

- `src/hooks/use_query_validation.ts` depends on stable callback identities. Read the comment above `queryValidationRef` before changing any dependency list.
- Analytics go through `ESQLEditorTelemetryService`, and events are registered in `src/telemetry/events_registration.ts`.

## Conventions

- i18n ids start with `esqlEditor.`.
- Tests are Jest: `node scripts/jest --config=src/platform/packages/private/kbn-esql-editor/jest.config.js`.
- When behavior or props change, update `README.md` in the same change.
