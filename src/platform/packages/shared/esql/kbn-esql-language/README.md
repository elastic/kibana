# ES|QL language library

The ES|QL language services used by Kibana's editors and apps: validation, autocomplete, hover, signature help, inline suggestions, document highlights and quick fixes. It also holds the definition of every ES|QL command, function and operator that those services work from.

The parser, the AST, the `Walker`, the mutation helpers, the pretty-printer and the query composer are **not** part of this package. They come from [`@elastic/esql`](https://github.com/elastic/esql-js), which this package builds on.

## What is where

| Path | What it holds |
| --- | --- |
| `src/language/` | The language features. See its [README](./src/language/README.md). |
| `src/commands/registry/` | One folder per ES\|QL command, with how it validates, autocompletes and changes the columns. See its [README](./src/commands/registry/README.md). |
| `src/commands/definitions/` | The types, constants and helpers that describe commands, functions, operators and settings. |
| `src/commands/definitions/generated/` | Function, operator, setting and command definitions generated from Elasticsearch by `@kbn/esql-scripts`. Do not edit these by hand. |
| `src/query_columns_service/` | Works out which columns a query produces. |
| `src/__tests__/` | Test helpers shared by the suites of this package. |
| `index.ts` | The public API of the package. |

Add a new command by following the [guide](../../../../plugins/shared/esql/ADD_COMMAND_GUIDE.md).

## Demo

Much of the functionality is demonstrated in the ES|QL AST Inspector example. Run it in Storybook:

```bash
pnpm storybook esql_ast_inspector
```

Or start Kibana with the example plugins enabled and open the _ES|QL AST Inspector_ plugin:

```bash
pnpm start --run-examples
```

## Tests

```bash
node scripts/jest --config src/platform/packages/shared/esql/kbn-esql-language/jest.config.js
node scripts/jest_integration --config src/platform/packages/shared/esql/kbn-esql-language/jest.integration.config.js
```

How the suites are organized is described in the [language README](./src/language/README.md#tests).
