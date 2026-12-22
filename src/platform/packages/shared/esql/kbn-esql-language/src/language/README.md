# ES|QL language features

The features that make an editor understand ES|QL: validation, autocomplete, hover, signature help, inline suggestions, document highlights and quick fixes. They do not depend on an editor. Each one takes the query text (and often the cursor offset) and returns plain data, which the editor then wraps in its own types (for example Monaco's).

## Folders

```
language
 | autocomplete        // suggestions for a query at a cursor position
 | code_actions        // quick fixes, keyed by the code of a validation message
 | document_highlight  // the occurrences of the item under the cursor
 | hover               // hover information
 | inline_suggestions  // inline (ghost text) suggestions
 | shared              // helpers shared by the features, such as the cursor context
 | signature_help      // the signature of the function being typed
 | validation          // checks a query and returns errors and warnings
```

What a command or a function _is_ (its arguments, how it validates, what it suggests, which columns it produces) lives next to the features, in [`commands/registry`](../commands/registry/README.md) and `commands/definitions`.

## The public functions

All of them are exported by `@kbn/esql-language`.

| Function | Returns |
| --- | --- |
| `validateQuery(queryString, callbacks?, options?)` | The errors and warnings of the query. |
| `suggest(fullText, offset, callbacks?)` | Suggestions at the cursor offset. |
| `getHoverItem(fullText, offset, callbacks?)` | What to show when hovering the offset. |
| `getSignatureHelp(fullText, offset, callbacks?)` | The signature of the function at the offset, if any. |
| `inlineSuggest(fullText, textBeforeCursor, callbacks?)` | The inline suggestions to insert at the cursor. The editor adds the range. |
| `getDocumentHighlightItems(fullText, offset)` | The occurrences to highlight. |
| `getQuickFixesForMessage({ queryString, message, callbacks? })` | The quick fixes of a validation message. |

`callbacks` is an `ESQLCallbacks`: the functions that fetch metadata such as sources, fields and policies. Every feature works without them and skips what needs the missing ones.

### Validation

`validateQuery` degrades gracefully. It skips the semantic checks that need a callback you did not pass: without `getSources` the indices are not validated, and without the field callbacks the fields are not. When you also pass `getSourcesByName`, validation calls it with the source names of the query instead of calling `getSources`, so checking a query does not need the list of every source.

```ts
import { validateQuery } from '@kbn/esql-language';

// All callbacks: a full validation
const myCallbacks = {
  getSources: async () => [{ name: 'index', hidden: false }],
  // ...
};
const { errors, warnings } = await validateQuery(
  'from index | stats 1 + avg(myColumn)',
  myCallbacks
);

// No callbacks: a purely syntactic validation
const syntactic = await validateQuery('from index | stats 1 + avg(myColumn)');
```

### Autocomplete

`suggest` works best effort with incomplete or invalid queries: it corrects the query before computing the suggestions (see `EDITOR_MARKER` in `commands/definitions/constants.ts` and `language/shared/parse_for_autocomplete_query.ts`). When a query cannot be handled, the result is empty.

```ts
import { suggest } from '@kbn/esql-language';

const queryString = 'from index | stats 1 + avg(myColumn) ';
const suggestions = await suggest(queryString, queryString.length - 1, myCallbacks);

// The text to insert for each suggestion
console.log(suggestions.map(({ text }) => text));
```

To use them in Monaco, map each suggestion to Monaco's completion item (`label`, `insertText`, whether it is a snippet, and so on).

### Quick fixes

Quick fixes are tied to validation messages. Given the query and a message, `getQuickFixesForMessage` returns the fixes, each with the fixed version of the query.

```ts
import { getQuickFixesForMessage } from '@kbn/esql-language';

const actions = await getQuickFixesForMessage({
  queryString: 'FROM my.wired.stream | WHERE no_such_field > 0',
  message: { code: 'unknownColumn' },
  callbacks: myCallbacks, // some fixes need `getSources`, for instance
});

for (const action of actions) {
  console.log(action.title, action.fixedText);
}
```

The fixes live in `code_actions/fixes_by_message_code.ts`. Each is keyed by the **code** of a message and has:

- `title`: the label shown to the user
- `fixQuery(query)`: rewrites the whole query, usually with the mutation helpers of `@elastic/esql`
- `displayCondition?`: `async (queryString, callbacks) => boolean`. Without it, the fix is offered whenever the message code is present. If it returns `false` or throws, no action is returned.

`getQuickFixesForMessage` returns an empty list when the code has no entry, the display condition fails, or `fixQuery` throws (for example when the query cannot be rewritten safely).

## How it works

The text is parsed with `@elastic/esql`, which gives a custom AST that is resilient to grammar changes. A feature combines three things:

1. the AST of the query,
2. the definitions of commands, functions and operators (`commands/definitions`, with the generated part in `commands/definitions/generated`) and the behavior of each command (`commands/registry`),
3. the `ESQLCallbacks`, for the metadata that only Elasticsearch knows.

Because the definitions are static files, most of them can change without touching the parser.

Validation takes the AST and returns a list of messages. Most of it follows from the definitions, with a few ad-hoc checks written for specific commands.

Autocomplete first finds where the cursor is (`getAutocompleteCursorContext`), which tells the feature whether it is in a command, an expression, a function argument and so on, then asks the registry of the command at the cursor, or the definitions, for the suggestions.

## Tests

The suites live next to the code, in `__tests__` folders and in `*.test.ts` files:

| Where | What |
| --- | --- |
| `validation/__tests__/` | The validation suites (`*_suite.ts`) and the unit tests that run them (`*.test.ts`). |
| `validation/integration_tests/` | Runs the same suites against a real Elasticsearch, to catch client-side false positives. |
| `autocomplete/__tests__/` | One file per area of autocomplete. `autocomplete/autocomplete.test.ts` is the older all-in-one file. |
| `../__tests__/` | Helpers shared with the command tests, such as `expectErrors` for a single command. |

Run them from the root of the repository:

```bash
node scripts/jest --config src/platform/packages/shared/esql/kbn-esql-language/jest.config.js
node scripts/jest_integration --config src/platform/packages/shared/esql/kbn-esql-language/jest.integration.config.js
```

To run one file, give its path as an argument.

### Validation tests

Each suite is a function that takes the `setup` factory, so the same cases run as unit tests and as integration tests:

```ts
// commands.test.ts
import { setup } from './helpers';
import { runCommandsValidationSuite } from './commands_suite';

runCommandsValidationSuite(setup);
```

Inside a suite, `setup()` returns `expectErrors`, an assertion that you wrap in a standard `it` or `test`:

```ts
it('should not return any errors for a valid inline cast', async () => {
  const { expectErrors } = await setup();

  await expectErrors('FROM index | EVAL col0 = 5::string', []);
  await expectErrors('FROM index | EVAL col0 = 5::string::int', []);
});
```

`expectErrors(query, expectedErrors, expectedWarnings?)` takes the query, the errors you expect (an empty list for none) and, optionally, the warnings.

### Autocomplete tests

`setup()` in `autocomplete/__tests__/helpers.ts` returns `suggest` and `assertSuggestions`. The cursor is where the caret character is in the query (`/` by default, or the character you pass to `setup`).

```ts
test('does not suggest "New line" when cursor is at the start of an empty line', async () => {
  const { suggest } = await setup();

  const result = await suggest('FROM index | LIMIT 10\n/');

  expect(result.map((s) => s.text)).not.toContain('\n');
});
```

`assertSuggestions(query, expected)` compares the suggestions with `expected`. It does not create a Jest test case itself, so wrap it in `it` or `test`. Pass `{ callbacks }` as the last argument to replace the default callback mocks.
