# ES|QL plugin

## This plugin only wires things together

- Language logic (parser, validation, autocomplete, hover, command definitions) belongs in `@kbn/esql-language`. To add a command, follow `ADD_COMMAND_GUIDE.md`.
- Editor UI belongs in `@kbn/esql-editor` (`src/platform/packages/private/kbn-esql-editor`).
- This plugin holds what connects them to Kibana: the lazy wrappers, the start services, the controls and update-query triggers, the enrichers, and the server routes and registry.

## Public API

- Other plugins render the editor through the lazy wrappers in `public/` (`ESQLLangEditor`, `ESQLMenu`, `QuickSearchVisor`, and the others exported by `public/index.ts`). Do not add static value imports of the editor component from `@kbn/esql-editor` outside this plugin: they pull the editor into the importing bundle. Type imports are fine.
- The plugin's contracts extend the editor's (`EsqlPluginStart extends EsqlPluginStartBase`, `ServiceDeps extends ESQLEditorDeps`). Add a member the editor needs to the editor's type, and one only the plugin needs to the plugin's. Do not declare it twice.
- Add an export to `public/index.ts` or `server/index.ts` only when another module imports it. Do not export "just in case".

## Server routes

- One file per route group in `server/routes/`, registered in `server/routes/index.ts`. Path constants live in `@kbn/esql-types` so the client and the server share them.
- Routes opt out of route-level authorization with the shared `routeSecurity` (`server/routes/route_security.ts`). Do not paste the `authz` block into a route.
- Data access goes through the scoped client (`asCurrentUser`) and the route's `authz` reason says so. `asInternalUser` appears only as `internalEsClient` in the AI routes. Do not use it elsewhere without asking.
- Reuse `server/routes/ai_route_utils.ts` in AI routes (`inferenceUnavailableResponse`, `noConnectorResponse`, `failureResponse`, `getChatModelForRequest`). Do not rewrite those responses inline: the client recognizes the no-connector error by its code.
- Count requests with `recordRouteSuccess` and `recordRouteFailure` from `server/metrics.ts`, not by calling the counter directly.
- Routes that call an LLM (`nl_to_esql`, `suggest_fix`, `explain_error`, `optimize_query`) check that `inference` is available first and return 503 if not. Routes that use `@kbn/agent-builder-genai-utils` (`nl_to_esql`, `suggest_fix`) load it with `await import(...)` after that check. A static import breaks when the inference plugin is omitted.

## Conventions

- i18n ids start with `esql.`.
- When a route, a contract or the public API changes, update `README.md` or `server/README.md` in the same change. Check each statement you write against the code.
