# I18n Tools

## Default messages extraction tool

### Description

The tool is used to extract default messages from all `*.{js, ts, jsx, tsx, html }` files in provided plugins directories to a JSON file.

It uses Typescript compiler to parse code and build an AST for each file. The tool is able to validate, extract and match IDs, default messages and descriptions only if they are defined statically and together, otherwise it will fail with detailed explanation. That means one can't define ID in one place and default message in another, or use function call to dynamically create default message etc.

### Path overrides

`pathOverrides` in each `.i18nrc.json` changes how the tooling treats a path. Keys are paths relative to that file, and every entry needs a `reason`:

```json
"pathOverrides": {
  "plugins/my_pre_ga_plugin": { "extraction": "skip", "reason": "pre-GA" },
  "packages/my_unregistered_package": { "untrackedCheck": "skip", "reason": "not internationalized yet" }
}
```

* `"extraction": "skip"` leaves the path's messages out of the extracted `en.json`, so they are not sent for translation. `i18n_check` still validates them. Use it for pre-GA plugins until they go GA.
* `"extraction": "extract"` sends the path for translation anyway. Use it for a devOnly package whose strings should be translated.
* `"untrackedCheck": "skip"` lets a path that is not registered under any namespace contain i18n messages.

For extraction, the nearest entry at or above a path that sets `"extraction"` wins, so an `"extract"` inside a skipped folder is honored. An entry with only `"untrackedCheck"` does not affect extraction. devOnly packages never ship, so `i18n_check` fails when a devOnly package that owns messages has no `extraction` decision. `node scripts/i18n_check --fix` adds one that skips it.

### Examples and restrictions

**Global restrictions**:

The `defaultMessage` and `description` must be string literals, template literals w/o expressions or string-only concatenation expressions, anything else is not allowed. The `id` can be only a string literal.

The `defaultMessage` must contain ICU references to all keys in the `values` and vice versa.

The `description` is optional, `values` is optional too unless `defaultMessage` references to it.

* **React (.jsx, .tsx)**

  * **\<FormattedMessage\>**

    ```jsx
    ...
    return (
      <p>
        <FormattedMessage
          id="pluginNamespace.messageId"
          defaultMessage="Default message string literal, {key}"
          values={{ key: 'value' }}
          description="Message context or description"
        />
        ...
      </p>
    );
    ...
    ```

    * JSX element can be parsed only if it is located in a JSX code block (not in a string).

  * **intl.formatMessage**

    ```jsx
    const MyComponentContent = ({ intl }) => (
      <input
        type="text"
        placeholder={intl.formatMessage(
          {
            id: 'pluginNamespace.messageId',
            defaultMessage: 'Default message string literal, {key}',
            description: 'Message context or description'
          },
          {
            key: 'value',
          }
        )}
      />
    );
    ```

    * Callee of call expression should be either `intl.formatMessage` or `*.intl.formatMessage`.

* **JavaScript or TypeScript (primarily server-side) (.js, .ts, .jsx, .tsx)**

  ```js
  i18n('pluginNamespace.messageId', {
    defaultMessage: 'Default message string literal, {key}',
    values: {
      key: 'value',
    },
    description: 'Message context or description',
  });
  ```

  or

  ```js
  i18n.translate('pluginNamespace.messageId', {
    defaultMessage: 'Default message string literal, {key}',
    values: {
      key: 'value',
    },
    description: 'Message context or description',
  });
  ```

  * Expression can be parsed only if it is located in syntactically valid JS/TS code. Do not use type assertions in TypeScript for `defaultMessage` or `description` properties, id argument or the second argument of `i18n*` call expression. It is never needed for i18n engine use cases.

### Usage

```bash
node scripts/i18n_extract --path path/to/plugin --path path/to/another/plugin --output-dir ./translations
```

* `--namespace` Filter which namespaces to extract from Kibana. All namespaces must be defined in the `.i18nrc.json` files.
* `--output-dir` specifies a path to a directory, where `en.json` will be created.\
In case of parsing issues, exception with the necessary information will be thrown to console and extraction will be aborted.
* `--include-config` specifies additional paths to `.i18nrc.json` files (may be useful for 3rd-party plugins)

### Output

`<output_path>/en.json`

The generated JSON/JSON5 file contains `formats` object and `messages` object with `id: message` or `id: {text, comment}` pairs. Messages are sorted by id.

**Example**:

```json
{
  "formats": {},
  "messages": {
    "pluginNamespace.message.id-1": "Default message text 1",
    "pluginNamespace.message.id-2": {
      "text": "Default message text 2",
      "comment": "Message context or description"
    }
  }
}
```

## Locale files integration tool

### Description

The tool is used for verifying locale file, finding unused / missing messages, key duplications and value references mismatches. If all these
checks are passing, the tool groups messages by namespaces and creates JSON files in right folders.

### Notes

The tool throws an exception if `formats` object is missing in locale file.

### Usage

```bash
node scripts/i18n_integrate --source path/to/locale.json --target x-pack/platform/plugins/private/translations/translations/locale.json
```

* `--source` path to the JSON file with translations that should be integrated.
* `--target` defines a single path to the JSON file where translations should be integrated to, path mappings from
[.i18nrc.json](../../../.i18nrc.json) are ignored in this case. It's currently used for integrating of Kibana built-in
translations that are located in a single JSON file within `x-pack/translations` plugin.
* `--dry-run` tells the tool to exit after verification phase and not write translations to the disk.
* `--include-config` specifies additional paths to `.i18nrc.json` files (may be useful for 3rd-party plugins)
* `--coverage-report` optional path to write a JSON coverage report comparing the extracted English messages
against the `--source` translations. The console summary (total / translated / missing / %) is always printed.


## Validation tool

### Description

The tool performs a number of checks on internationalized labels and verifies whether they don't conflict with the existing translations.

### Notes

We don't catch every possible misuse of i18n framework, but only the most common and critical ones.

To perform translations compatibility checks tool relies on existing translations referenced in `translations` section of [.i18nrc.json](../../../.i18nrc.json).

Currently auto-fixer (`--fix`) can only automatically fix three types of errors:

* incompatible translation - this error means that the value references in internationalized label differ from the ones
in the existing translation. The fix removes the translation entry.

* unused translation - this error means that the translations file includes label that doesn't exist anymore. The fix removes the translation entry.

* undecided devOnly package - a devOnly package owns messages but has no `extraction` decision in `pathOverrides`. The fix adds `"extraction": "skip"` for it in the `.i18nrc.json` that registers its namespace.

### Usage

```bash
node scripts/i18n_check --fix
```

* `--fix` tells the tool to try to fix as much violations as possible. All errors that tool won't be able to fix will be reported.
* `--namespace` Filter which namespaces to run the i18n checker on. All namespaces must be defined in the `.i18nrc.json` files. This is useful when ran locally against a subset of namespaces on a branch.
* `--ignore-unused` Check against the translation files. Remove outdated message that are no longer inside codebase
* `--ignore-incompatible` Check against the translation files. Remove messages insied the code base that are no longer compatible with the defaultMessage inside the codebase (variables changed)
* `--ignore-untracked` Check against the codebase. Skip the check that fails on files containing i18n messages under a path that is neither registered under a namespace nor covered by a `pathOverrides` entry with `"untrackedCheck": "skip"` in the `.i18nrc.json` files. This check runs by default, including in CI, regardless of `--namespace`.
* `--ignore-malformed` Check against the codebase. Ignore messages with malformed ICU syntax.
* `--include-config` specifies additional paths to `.i18nrc.json` files (may be useful for 3rd-party plugins)