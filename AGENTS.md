# Kibana

## Setup
- Use the Node version pinned in `.nvmrc` (matches `engines.node` in `package.json`).
- Run `node scripts/kbn bootstrap` for initial setup, after switching branches, or when encountering dependency errors
- In a River session, the serverless stack images are pre-pulled and the session has no registry login: start the stack with `pnpm es serverless --projectType <type>` and Kibana with `pnpm serverless-<type>` as usual (the stateful `elasticsearch` and `kibana` services use the same ports, so stop them first). With UIAM, mock IdP logins need a numeric username.

## Overview
- Kibana is organized into modules, each defined by a `kibana.jsonc`: core, packages, and plugin packages. Aside from tooling and testing, most code lives in these modules.
- Packages are reusable units with explicit boundaries and a single public entry point (no subpath imports), usually with a focused purpose.
- Plugins are a package type (`type: "plugin"`) that include a plugin class with setup/start/stop lifecycles, utilized by the core platform to enable applications.
- **Server plugin entry (`server/index.ts`)** should not load `./plugin` until the plugin may run. Use `import type` (and `export type`) for types from `./plugin`, keep shared config in `config.ts` / `../common/config` (not re-exported runtime values from `./plugin` at the entry), and instantiate the implementation with `await import('./plugin')` inside the async `plugin` initializer. Static value imports, `export { … }` / `export *` of values, `import './plugin'`, and `require('./plugin')` in that entry force Node to parse and execute `plugin.ts` even when the plugin is disabled. The `@kbn/eslint/no_sync_import_from_plugin` oxlint rule (configured in `.oxlint/kibana.mts`) enforces this on plugin `server/index.ts` files (see [PR #170856](https://github.com/elastic/kibana/pull/170856) and [issue #171080](https://github.com/elastic/kibana/issues/171080)).
- Plugins that depend on other plugins rely on the contracts returned by those lifecycles, so circular dependencies must be avoided.
- Module IDs (typically `@kbn/...`) live in `kibana.jsonc`; `package.json` names are derived where present.
- Plugin IDs are additional camelCase IDs under `plugin.id` in `kibana.jsonc`, used by core platform and other plugins.
- Modules are grouped by domain (platform vs solutions) with visibility rules (`shared` vs `private`) that limit cross-group access.
- Utility scripts live in `scripts/` (e.g., `node scripts/generate.js`).
- If a user correction contradicts this doc or any skills you followed, or missing guidance caused avoidable work, submit DevEx feedback: `echo "..." | scripts/devex_feedback.sh` (include the gap and suggested fix).

## Testing
Run `node scripts/check.js --scope=local|staged|branch` to validate changes (Jest, types, linting). It does not format; run oxfmt separately (see Formatting).

### Jest unit
`node scripts/jest [--config=<pathToConfigFile>] [TestPathPattern]`
- Config is auto-discovered from the test file path (walks up to nearest `jest.config.js`). Simplest usage:
  `node scripts/jest src/core/packages/http/server-internal/src/http_server.test.ts`
- Only one `--config` per run. To test multiple packages, run separate commands.

### Jest integration
`node scripts/jest_integration [--config=<pathToConfigFile>] [TestPathPattern]`
- Auto-discovers `jest.integration.config.js` (not `jest.config.js`). Same single-config constraint as above.

### Function Test Runner (FTR)
`node scripts/functional_tests [--config <file1> [--config <file2> ...]]`
- For new tests, prefer using Scout

### Scout (UI/API with Playwright)
`node scripts/scout run-tests --arch stateful --domain classic --config <scoutConfigPath>` (or `--testFiles <specPath1,specPath2>`)
- When iterating, start the stack once with `node scripts/scout start-server --arch stateful --domain classic` and run `run-tests` against it, instead of rebooting ES+Kibana on every run.
- Before creating or editing anything under `test/scout*`, load the `scout-ui-testing` or `scout-api-testing` skill. Before opening the PR, run `scout-best-practices-reviewer` on the diff. When migrating an FTR or Cypress test, use `scout-migrate-from-ftr` or `cypress-to-scout-migration` and compare the removed scenarios with the new ones.

### Test quality
- A new test must fail without the change: for every new branch, guard, limit, error path or multi-step write, add a test that fails if that line is removed or inverted. A bug-fix test must fail on the pre-fix code.
- Test the registered listener, route or form, not only the helper it calls; do not mock the path you changed.
- Assert concrete values: status and error `code` (not message text), exact sets (not `arrayContaining`), real contents (not `toBeDefined()`, key lists or call counts).
- Do not compare a value to a copy of itself, and do not pin prose or ordering that the contract does not define.
- No conditionals inside tests, no wall-clock time (use fake timers with a fixed `now`), and restore globals and spies in `afterEach`.
- Setup and teardown must touch only data the test created, and restore a shared setting or flag to its prior value instead of clearing or forcing it.
- Cover boundary values (at, below and above a limit) and, for data stored per space, a second space.

## Code Style Guidelines
Follow existing patterns in the target area first; below are common defaults.

### Type check
`node scripts/type_check [--project path/to/tsconfig.json]`
- Without `--project` it checks **all** projects (very slow). Always scope to a single project:
  `node scripts/type_check --project src/core/packages/http/server-internal/tsconfig.json`
- Only one `--project` per run. To check multiple packages, run separate commands.
- `.buildkite/` is **not** a valid target for `scripts/type_check`. Buildkite scripts live in a separate workspace; typecheck them with `npm run typecheck` from inside `.buildkite/`.

### TypeScript & Types
- Use TypeScript for all new code; avoid `any` and `unknown`.
- Prefer explicit return types for public APIs and exported functions.
- Use `import type` for type-only imports.
- Avoid non-null assertions (`!`) unless locally justified.
- Prefer `readonly` and `as const` for immutable structures.
- Prefer const arrow functions
- Prefer explicit import/exports over "*"
- Prefer destructuring of variables, rather than property access
- Never suppress type errors with `@ts-ignore`, `@ts-expect-error`; fix the root cause.

### Linting
`node scripts/lint --fix $(git diff --name-only --diff-filter=d HEAD)` (oxlint; rules configured in `.oxlint/`)
- Add new untracked files to the path list. With no paths, `scripts/lint` and `scripts/oxfmt` process the whole repo, so skip both when no JS/TS file changed.
- Never suppress linting errors with lint-disable comments (`eslint-disable` / `oxlint-disable` directives); fix the root cause.
- Plugin `server/index.ts` files are checked by `@kbn/eslint/no_sync_import_from_plugin` (see plugin server entry note above).

### Formatting
`node scripts/oxfmt $(git diff --name-only --diff-filter=d HEAD)`
- JS/TS is formatted by oxfmt (`.oxfmtrc.json`); CI enforces it. Run it after linting so lint autofixes get formatted; `--check` only reports.
- Format only the files you changed; do not reformat unrelated code.

### Naming
- `PascalCase` for classes, types, and React components.
- `camelCase` for functions, variables, and object keys.
- New filenames must be `snake_case` (lowercase with underscores) unless an existing convention requires otherwise.
- Use descriptive names; avoid single-letter names outside tight loops.

### Control Flow & Error Handling
- Prefer early returns and positive conditions.
- Handle errors explicitly; return typed errors from APIs when possible.
- Keep async logic linear; avoid nested `try` blocks when possible.
- Never map a failure to an empty, complete or zero result; keep loading, empty, error and partial states distinct. Do not swallow failures (`Promise.allSettled`, empty `catch`) without logging them.
- Match errors by type or status code, not by message substring; if there is no typed error to match, add one. Expected conditions (not found, conflict, an upstream 4xx) map to 404/409 or the upstream status and `debug` logs, not 400/500 or `error`.
- Use a `Map` or `Object.hasOwn` for lookups keyed by user or data input (`constructor` and `__proto__` are valid keys).

### UI Component Selection and Styling
- Reuse existing components from the target module and shared packages it can depend on. Prefer `@kbn/ui-*` packages under `src/platform/kbn-ui` over equivalent `@elastic/eui` components — they encode Kibana-specific behavior and conventions.
- Treat every component you consume as encapsulated; customize it through its public props and supported composition points.
- Do not target a component's internal DOM, internal or generated class names, or use `!important` to override its appearance. Existing instances of these patterns are not precedent.
- When the public API cannot meet the requirement: if changing the component is in scope, extend its public API; otherwise implement the closest supported result and recommend consulting its owning team (`owner` in `kibana.jsonc`; `@elastic/eui-team` for EUI). Treat duplicating a component as a last resort.
- Style with Emotion (`@emotion/react`) and EUI design tokens; reserve inline styles for runtime-computed values.

### Schema validation
- When adding `schema.string()` / `schema.arrayOf()` / `schema.recordOf()` / `schema.mapOf()` (`@kbn/config-schema`) or `z.string()` / `z.array()` (`zod`) for HTTP request input, always bound them (`maxLength` / `maxSize` / `.max()`) to prevent unbounded-input DoS.
- For semantic string fields, prefer the built-in helpers from `@kbn/config-schema` / `@kbn/zod` (`savedObjectId`, `savedObjectType`, `savedObjectVersion`, `spaceId`, `displayName`, `description`, `searchFilter`, `aggregation`, `querySortField`, `urlString`, `pemCertificate`, `version`) over ad-hoc limits; override with `{ maxLength }` only to keep an existing stricter contract. When no semantic helper fits the field, use `boundedString({ maxLength })`. On existing routes with unknown real-world lengths, use `.warn({ label })` (static label only) to report instead of reject. If a field truly can't be bounded, use `unboundedString({ reason })` instead of a CodeQL suppression. See `docs/extend/key-concepts/security/bounded-string-schemas.md`.
- Bounds are not only for HTTP request strings and arrays. Also bound numbers (`min` / `max`), page sizes (not above `index.max_result_window`), intervals, and the inputs of workflow steps, connector specs, tasks and agent tools. Bound the combined payload, not only each value; use bytes for size limits.

## Data and Privilege Safety
- Check the Elasticsearch response, not only the throw: `timed_out`, `_shards.failed`, bulk `errors`, and `updateByQuery` / `deleteByQuery` `failures` and `version_conflicts`. Stop destructive steps on a partial result. Page with a unique tiebreaker, and do not present a truncated total as exact.
- Code that runs as the internal user (`asInternalUser`, unscoped saved object clients, task, event and cascade handlers) must re-check the caller's privilege and space, or state why a lower-privileged caller cannot trigger it. Authorize before validating against stored data. Never take identity from a header, request id or workflow context that the caller can set. Do not return raw upstream or ES error text to users, and do not store, log or return secrets or sensitive fields (credentials, tokens, prompts, personal data) in metadata, execution history or read paths.
- For multi-step writes, decide what happens when each step fails. Make handlers idempotent on terminal states, retry 409s, do destructive steps last, and forward the abort signal in loops and tasks.
- When you add or change a stored index, stream, cursor or message ID, say how existing data, delete cascades, retention and multi-node startup behave.
- A new restriction, validation or default must keep existing valid inputs, saved data and configurations working; say how you checked.
- For aggregations, time windows, units and time zones, state the semantics (inclusive or exclusive bounds, unit, zone) and test a boundary.
- Run user-supplied regular expressions with a bounded engine (for example `re2js`), not a plain `RegExp`.

## Internationalization (i18n)
- Guidelines are found in src/platform/packages/shared/kbn-i18n/GUIDELINE.md
- Run `node scripts/i18n_check --fix` to check for and fix errors.

## CI
- Use the `bk` CLI when interacting with Buildkite.

## Contribution Hygiene
- Unsure: read more code; if still stuck, ask w/ short options. Never guess.
- Fix root cause (not band-aid).
- Make focused changes; avoid unrelated refactors.
- Update docs and tests when behavior or usage changes. Search `docs/`, READMEs, OpenAPI text, JSDoc, tests and the PR description for the old claim, and state only what the code guarantees.
- Before adding a helper, constant, regex, type, limit or component, search the repo (including the owning plugin's `common/`) for an existing one and import it. Define each value once.
- Before finishing, re-read your diff for unused exports, parameters and constants, branches an earlier check made unreachable, names left over from a rename, and plugin dependencies left behind in `kibana.jsonc`, `tsconfig.json` or `moon.yml`. Do not add defensive checks for states the types or callers already rule out.
- When you fix or change one code path, check the sibling paths that do the same thing (other routes, consumers, registries, generated clients) and update them in the same PR or say why not.
- For anything under `docs/`, read `docs/AGENTS.md`.
- Before opening a PR, run the `pre-pr-self-review` skill on your diff.
- Never remove, skip, or comment out tests to make them pass; fix the underlying code.
- Only comment exported functions with one concise sentence and non-trivial code paths.
