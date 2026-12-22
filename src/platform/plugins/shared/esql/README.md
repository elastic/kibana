# @kbn/esql

Plugin id `esql`. It wires the ES|QL editor into Kibana and serves the backend the editor needs.

- **Browser** (`public/`): the lazily loaded `ESQLLangEditor`, editor UI exports, the ES|QL controls and update-query triggers, and the enricher services.
- **Server** (`server/`): internal routes for autocomplete, views, lookup indices and the AI features, plus the extensions registry. See [server/README.md](server/README.md).

The editor itself lives in [`@kbn/esql-editor`](../../../packages/private/kbn-esql-editor/README.md). Parsing, validation and autocomplete live in [`@kbn/esql-language`](../../../packages/shared/esql/kbn-esql-language/README.md).

## Using the editor

Add `esql` to your plugin dependencies and `requiredBundles` in `kibana.jsonc`, and `@kbn/esql` to your `tsconfig.json`.

```tsx
import { ESQLLangEditor } from '@kbn/esql/public';

<ESQLLangEditor
  query={query} // AggregateQuery, e.g. { esql: 'FROM logs-* | LIMIT 10' }
  onTextLangQueryChange={setQuery}
  onTextLangQuerySubmit={onSubmit}
/>;
```

All props are documented on `ESQLEditorProps` in [`@kbn/esql-editor`](../../../packages/private/kbn-esql-editor/src/types.ts).

## Public exports

`public/index.ts` exports `ESQLLangEditor`, `QuickSearchVisor`, `ESQLMenu`, `EsqlEditorActionsProvider`, `EsqlEditorActionsRegister`, `useESQLQueryStats`, `useIsNlToEsqlAvailable`, and the editor prop and API types. The editor components are lazy wrappers, so importing them does not load the editor bundle.

## Setup contract

`EsqlPluginSetup` lets plugins enrich autocomplete results. Enrichers from several plugins are chained in registration order.

- `registerSourceEnricher(enricher)` enriches source suggestions (`ESQLSourceResult[]`). The editor does not pass it the sources of remote clusters, except with a project routing (cross-project search), where all sources come in one list.
- `registerViewEnricher(enricher)` enriches view suggestions (`EsqlView[]`).

A source result can be augmented with:

- `title`: display label, overrides `name` in the suggestion list.
- `description`: markdown shown in the autocomplete detail popup.
- `links`: array of `{ label, url }` shown in the detail popup.
- `type`: one of `SOURCES_TYPES.*` (for example `WIRED_STREAM`, `CLASSIC_STREAM`).

```ts
setup(core, { esql }) {
  esql?.registerSourceEnricher(async (sources) =>
    sources.map((source) => ({ ...source, description: `Custom description for ${source.name}` }))
  );
}
```

Add `esql` to `optionalPlugins` in your `kibana.jsonc` and declare `esql?: EsqlPluginSetup` in your setup dependencies.

## Start contract

`EsqlPluginStart` extends `EsqlPluginStartBase` from `@kbn/esql-editor`, the part of the contract the editor uses: `variablesService`, `isServerless`, `isInferenceAvailable`, `getLicense`, `hasEnterpriseLicense`, `hasInferenceConnector`, `enrichSources` and `enrichViews`. It adds `getTelemetryService`.

## Adding a new ES|QL command

Follow the [guide](ADD_COMMAND_GUIDE.md).
