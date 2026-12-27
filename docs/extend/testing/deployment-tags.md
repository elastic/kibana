---
navigation_title: Deployment tags
---

# Deployment tags [scout-deployment-tags]

Deployment tags declare **where a test suite is expected to run**. Add them to every `test.describe()` (or `apiTest.describe()` / `spaceTest.describe()`), then use `--grep` when running tests to target a specific environment.

Tags follow this shape:

- `@<location>-<arch>-<domain>`

Where:

- **location**: `local` or `cloud`
- **arch**: `stateful` or `serverless`
- **domain**: `classic`, `search`, `observability_complete`, `security_complete`, …

## Use the `tags` helper [scout-deployment-tags-using]

Use the `tags` helper (see the full list below) to declare where your tests should run. The `tags.stateful.*` and `tags.serverless.*` helpers expand to **both** `@local-*` and `@cloud-*` targets:

```ts
test.describe(
  'My suite',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    // ...
  }
);
```

This is equivalent to assigning all of these tags:

- `@local-stateful-classic` (local stateful)
- `@cloud-stateful-classic` (Elastic Cloud)
- `@local-serverless-security_complete` (local serverless)
- `@cloud-serverless-security_complete` (Elastic Cloud)

To restrict a test to **local environments** only, use the matching [`tags.local.*`](#scout-deployment-tags-local) helpers:

```ts
test.describe(
  'My suite',
  // This suite needs server settings that cannot be changed on Cloud.
  { tag: [...tags.local.stateful.classic, ...tags.local.serverless.security.complete] },
  () => {
    // ...
  }
);
```

This test will only run locally (stateful classic and serverless Security complete tier), and will be skipped by Elastic Cloud pipelines.

## Pick the right tags [scout-deployment-tags-pick]

Pick the narrowest scope that's still correct for the feature under test, as every extra deployment target spins up an additional run:

| The test covers…                                 | Use                                                                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| A platform feature that works everywhere         | [`tags.deploymentAgnostic`](#scout-deployment-tags-deployment-agnostic)                                              |
| A solution feature                               | `tags.stateful.classic` + `tags.serverless.<solution>` (use `.complete` when the solution has tiers)                 |
| Behavior specific to one serverless project tier | The explicit tier tag, e.g. `tags.serverless.security.essentials` or `tags.serverless.observability.logs_essentials` |
| Behavior that only exists on stateful            | `tags.stateful.classic` alone                                                                                        |
| Behavior that needs local server settings        | The matching [`tags.local.*`](#scout-deployment-tags-local) helpers                                                   |
| Behavior that depends on FIPS mode               | The deployment tags above plus a [limit tag](#scout-deployment-tags-limit), for example `tags.limit.only.fips`       |

::::::{warning}
Don't reach for `tags.deploymentAgnostic` from a solution module. It runs your test across every solution and is expensive — use explicit per-deployment tags instead. See the [`tags.deploymentAgnostic` note](#scout-deployment-tags-deployment-agnostic).
::::::

## Common shortcuts [scout-deployment-tags-shortcuts]

### `tags.deploymentAgnostic` [scout-deployment-tags-deployment-agnostic]

Use this tag for **platform** specs that need to run across every standard deployment type. It expands to:

- `tags.stateful.all`
- `tags.serverless.search`
- `tags.serverless.observability.complete`
- `tags.serverless.security.complete`

VectorDB is excluded because it has no stateful counterpart.

::::{warning}
`tags.deploymentAgnostic` runs your test across all solutions, which is expensive. If your test lives in a solution module, use explicit targets instead (e.g. `[...tags.stateful.classic, ...tags.serverless.observability.complete]`).
::::

### Local targets [scout-deployment-tags-local]

Use `tags.local.*` when a suite depends on a local Kibana server and cannot run against Elastic Cloud. For example, a custom server configuration may need startup arguments that a Cloud deployment does not accept. Each helper selects one `@local-*` target:

| Helper                                                | Target                                  |
| ----------------------------------------------------- | --------------------------------------- |
| `tags.local.stateful.classic`                         | Local stateful classic                  |
| `tags.local.serverless.search`                        | Local serverless Search                 |
| `tags.local.serverless.observability.complete`        | Local serverless Observability Complete |
| `tags.local.serverless.observability.logs_essentials` | Local serverless Logs Essentials        |
| `tags.local.serverless.security.complete`             | Local serverless Security Complete      |
| `tags.local.serverless.security.essentials`           | Local serverless Security Essentials    |
| `tags.local.serverless.security.ease`                 | Local serverless Security EASE          |
| `tags.local.serverless.vectordb`                      | Local serverless VectorDB               |

List the targets the suite supports explicitly. You can combine local and regular helpers when only one architecture needs a local server:

```ts
test.describe(
  'My suite',
  // The serverless setup requires a local-only server configuration.
  { tag: [...tags.stateful.classic, ...tags.local.serverless.observability.complete] },
  () => {
    // ...
  }
);
```

Add a short comment explaining why a suite uses local targets, so its Cloud coverage can be revisited when that restriction is removed. Use the typed helpers instead of writing raw `@local-*` strings.

### Stateful [scout-deployment-tags-stateful]

| Helper                  | What it targets                                                  |
| ----------------------- | ----------------------------------------------------------------- |
| `tags.stateful.all`     | All stateful runs CI currently schedules (today: `classic`)       |
| `tags.stateful.classic` | {icon}`logo_elastic_stack` The only stateful domain CI schedules  |

::::{note}
Kibana CI only schedules stateful test runs tagged `classic` — always tag stateful coverage with
`tags.stateful.classic`, regardless of which solution view the test targets. If your test needs a
specific solution view (Search, Observability, Security) on stateful, tag it with
`tags.stateful.classic` and switch the solution view at runtime via the Kibana API,
`scoutSpace.setSolutionView()`, instead of reaching for a per-solution stateful tag.

Per-solution stateful domains (search, observability, security) aren't exposed by the
`tags.stateful` helper, and are also blocked as raw tag strings (for example `@local-stateful-search`) by
the `@kbn/eslint/scout_no_deprecated_tags` lint rule. This isn't a permanent limitation — Kibana CI
doesn't schedule those combinations yet — so the helper can expose them again once CI support
lands.
::::

### Serverless (by solution) [scout-deployment-tags-serverless]

#### All serverless targets [scout-deployment-tags-serverless-all]

| Helper                | What it targets        |
| --------------------- | ---------------------- |
| `tags.serverless.all` | All serverless targets |

#### Search [scout-deployment-tags-serverless-search]

| Helper                   | Project type                      |
| ------------------------ | --------------------------------- |
| `tags.serverless.search` | {icon}`logo_elasticsearch` Search |

#### Observability [scout-deployment-tags-serverless-observability]

| Helper                                          | Project type                                               |
| ----------------------------------------------- | ---------------------------------------------------------- |
| `tags.serverless.observability.all`             | {icon}`logo_observability` All Observability project tiers |
| `tags.serverless.observability.complete`        | {icon}`logo_observability` Observability (Complete)        |
| `tags.serverless.observability.logs_essentials` | {icon}`logo_observability` Observability (Logs Essentials) |

#### Security [scout-deployment-tags-serverless-security]

| Helper                                | Project type                                     |
| ------------------------------------- | ------------------------------------------------ |
| `tags.serverless.security.all`        | {icon}`logo_security` All Security project tiers |
| `tags.serverless.security.complete`   | {icon}`logo_security` Security (Complete)        |
| `tags.serverless.security.essentials` | {icon}`logo_security` Security (Essentials)      |
| `tags.serverless.security.ease`       | {icon}`logo_security` Security (EASE)            |

#### VectorDB [scout-deployment-tags-serverless-vectordb]

| Helper                    | Project type |
| ------------------------- | ------------ |
| `tags.serverless.vectordb` | VectorDB     |

This expands to `@local-serverless-vectordb` and `@cloud-serverless-vectordb`. VectorDB is included in `tags.serverless.all`, but not in `tags.deploymentAgnostic` (this project type doesn't have a stateful counterpart). Add its explicit tags when the test needs VectorDB coverage.

### `tags.performance` [scout-deployment-tags-performance]

Use `tags.performance` for performance tests. It assigns the `@perf` tag.

For the authoritative list (and the exact tag strings), see `src/platform/packages/shared/kbn-scout/src/playwright/tags.ts` or just rely on editor autocomplete.

## Subset tags [scout-deployment-tags-subset]

Subset tags mark a suite as part of a **named slice** of the test suite that only some pipelines run, so those pipelines can ask for just that slice. Tags follow this shape:

```
@subset/<name>
```

| Subset        | Description                                                      |
| ------------- | ---------------------------------------------------------------- |
| `stagingGate` | Runs against a build candidate on Staging, before it is promoted |

A subset tag is **additive**: it only matters to a run that asks for the subset by name. Adding one never takes the suite out of the pull request and on-merge runs it already takes part in.

Add the subset tag next to the deployment tags:

```ts
test.describe(
  'Build candidate smoke test',
  { tag: [...tags.deploymentAgnostic, tags.subset.stagingGate] },
  () => {
    // ...
  }
);
```

A subset narrows a deployment selection rather than being one, so Scout rejects a suite that has only subset tags.

### How subsets are applied [scout-deployment-tags-subset-runs]

A run asks for a subset with `--subset <name>`, or with the `SCOUT_SUBSET` environment variable when no flag is given, which Scout composes with the deployment tag into the single pattern Playwright filters on, so a suite needs **both** tags to run. Omitting both changes nothing, which is why pipelines that don't ask for a subset are unaffected. See [Run tests](./run-scout-tests.md#scout-run-tests-subset).

Adding a new subset means adding its name to `SCOUT_TEST_SUBSET_VALUES` in `@kbn/scout-info` and its tag to `tags.subset`. Tagging suites for a subset that already exists touches only the test files.

## Limit tags [scout-deployment-tags-limit]

Limit tags filter tests by **target attributes**: properties of the environment a run executes in that the deployment target doesn't capture, such as Kibana running in FIPS mode. They are a separate concept from deployment tags and complement them rather than replace them: a suite still needs at least one deployment tag to be discovered at all. Unlike a [subset tag](#scout-deployment-tags-subset), a limit tag is **exclusive**: it applies to every run, and takes the suite out of the ones whose attributes it does not match.

Tags follow this shape:

- `@limit/<only|except>-<attribute>`

These are the available tags:

| Helper                               | Use when the test…                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `tags.limit.only.fips`               | is designed for [FIPS mode](../contributing/ci-and-build/debugging-fips-test-failures.md) (skipped everywhere else) |
| `tags.limit.except.fips`             | is relevant everywhere except in FIPS mode (skipped there)                                                          |
| `tags.limit.only.upgradeAssistant`   | needs a stack upgrade environment for Upgrade Assistant (skipped everywhere else)                                   |
| `tags.limit.except.upgradeAssistant` | is relevant everywhere except in that upgrade environment (skipped there)                                           |

::::::{note}
No CI pipeline declares `upgradeAssistant` yet, so `tags.limit.only.upgradeAssistant` suites don't run on CI. Use it instead of `.skip` for Upgrade Assistant suites that wait on that environment.
::::::

If a test would need more `except` tags than there are environments it actually applies to, it's an `only` test.

::::::{warning}
Use limit tags sparingly, and never to skip a deployment target (cloud, serverless, a project type): that's what [deployment tags](#scout-deployment-tags-pick) are for.
::::::

Add the limit tag next to the deployment tags:

```ts
test.describe(
  'FIPS-specific behavior',
  { tag: [...tags.deploymentAgnostic, tags.limit.only.fips] },
  () => {
    // ...
  }
);
```

A single test can carry a limit tag too, as long as the enclosing `describe` provides the deployment tags: `test('...', { tag: [tags.limit.except.fips] }, async () => { ... })`. Suites without a limit tag run regardless of attributes.

Scout rejects a suite that has only limit tags, or that combines `only` and `except` for the same attribute (it could never run). A limit and a subset combine with an "and": a run asking for `stagingGate` against a non-FIPS target skips a suite tagged `@subset/stagingGate` **and** `tags.limit.only.fips`.

### How limits are applied [scout-deployment-tags-limit-attributes]

1. Tag the suite with a limit tag.
2. Make sure the run declares its target attributes, so Scout can skip the suites whose limit tags don't apply. Scout never detects attributes on its own; with none declared, suites with a `limit.only` tag are skipped and suites with a `limit.except` tag run.

On CI, attributes are declared automatically from the build. Locally, pass them to `scout run-tests` with `--targetAttribute` (see [Run tests](./run-scout-tests.md#scout-run-tests-target-attributes)).

::::::{note}
Use tags to **include** suites where they make sense, instead of skipping suites after the fact.
::::::

## Lint rules for tags [scout-deployment-tags-lint]

These lint rules check how Scout suites are tagged:

| Rule                                    | What it does                                                                                                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kbn/eslint/scout_no_deprecated_tags`  | Rejects deprecated string tags such as `@ess` and `@svlOblt`, and per-solution stateful domain tags.                                                                                  |
| `@kbn/eslint/scout_prefer_both_arch_tags` | Warns when a suite targets only stateful or only serverless. It also understands `tags.local.*`. Enabled for Observability, except for the single-architecture plugins.               |
| `@kbn/eslint/scout_require_tags`        | Requires every root-level `describe` to declare `tag`. A suite without a `tag` passes if its tests are tagged individually. Enabled for Observability only.                           |

