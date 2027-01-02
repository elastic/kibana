# @kbn/scout

`kbn-scout` is a modern test framework for Kibana. It uses Playwright for UI integration tests. Its primary goal is to enhance the developer experience by offering a lightweight and flexible testing solution to create UI tests next to the plugin source code. This README explains the structure of the `kbn-scout` package and provides an overview of its key components.

### Table of Contents

1. Overview
2. Folder Structure
3. Key Components
4. Test Tags
5. How to Use
6. Contributing
7. Running tests on CI

### Overview

The `kbn-scout` framework provides:

- **Ease of integration:** a simplified mechanism to write and run tests closer to plugins.
- **Deployment-agnostic tests:** enables the testing of Kibana features across different environments (e.g., Stateful, Serverless).
- **Fixture-based design:** built on Playwright's fixture model to modularize and standardize test setup.
- **Focus on Developer Productivity:** faster test execution and minimal boilerplate for writing tests.

### Folder Structure

The `kbn-scout` structure includes the following key directories and files:

```
src/platform/packages/shared/kbn-scout/
├── src/
│   ├── cli/
│   ├── common/
│   │   ├── services/
│   │   ├── utils/
│   │   └── constants.ts
│   ├── config/
│   │   ├── discovery/
│   │   ├── loader/
│   │   ├── schema/
│   │   ├── serverless/
│   │   ├── stateful/
│   │   ├── utils/
│   │   ├── config.ts
│   │   └── constants.ts
│   ├── execution/
│   ├── playwright/
│   │   ├── config/
│   │   ├── fixtures/
│   │   │   └── scope/
│   │   │       ├── test/
│   │   │       └── worker/
│   │   ├── global_hooks/
│   │   ├── page_objects/
│   │   ├── runner/
│   │   │   ├── config_loader.ts
│   │   │   ├── config_validator.ts
│   │   │   ├── flags.ts
│   │   │   └── run_tests.ts
│   │   ├── test/
│   │   ├── types/
│   │   ├── utils/
│   │   ├── expect.ts
│   │   └── tags.ts
│   ├── servers/
│   │   ├── flags.ts
│   │   ├── run_elasticsearch.ts
│   │   ├── run_kibana_server.ts
│   │   └── start_servers.ts
│   └── types/
└── README.md
```

### Key Components

The `kbn-scout` package has been updated with a new structure to better organize components by their scope and functionality. Here's an overview of the key components:

1. **src/cli/**

Contains the logic to start servers, with or without running tests. It is accessed through the `scripts/scout` script.

2. **src/common/**

The `services` directory includes test helpers used across UI and API integration tests, such as Kibana and Elasticsearch `clients`, `esArchiver`, and `samlSessionManager`. These services are used to initialize instances and expose them to tests via Playwright worker fixtures. The `utils` directory contains shared utilities, while `constants.ts` defines common constants used throughout the framework.

3. **src/config/**

The `config` directory holds configurations for running servers locally. The `serverless` and `stateful` directories contain deployment-specific configurations. Configuration attributes are defined in the `schema` directory. The `discovery` directory contains logic for finding and validating test configurations, while `utils` provides configuration-related utilities. The `Config` class in `config.ts` serves as the main entry point. It is instantiated using the config loader in the `loader` directory. This instance is compatible with the `kbn-test` input format and is passed to functions for starting servers.

4. **src/execution/**

Contains CI execution-related logic to group tests into lanes that run efficiently within time constraints.

5. **src/playwright/**

#### Config

The `playwright` directory manages the default Playwright configuration. It exports the `createPlaywrightConfig` function, which is used by Kibana plugins to define Scout playwright configurations and serves as the entry point to run tests.

```ts
import { createPlaywrightConfig } from '@kbn/scout';

export default createPlaywrightConfig({
  testDir: './tests',
  workers: 2,
  runGlobalSetup: true, // to trigger setup hook before the tests (e.g. to ingest ES data)
});
```

Scout relies on configuration to determine the test files and opt-in [parallel test execution](https://playwright.dev/docs/test-parallel) against the single Elastic cluster.

When `runGlobalSetup: true` is set, Scout also auto-discovers an optional `global.teardown.ts` next to `global.setup.ts`. Use `globalTeardownHook(...)` in that file to reset shared cluster/Kibana state once after all workers finish (even on failure) — for example, dropping legacy/hand-indexed data ingested by `global.setup.ts` or reverting feature-flag overrides. The teardown surface intentionally excludes `esArchiver`; use `esClient`/`kbnClient`/`apiServices` instead. See [`docs/extend/testing/global-setup-hook.md`](../../../../../docs/extend/testing/global-setup-hook.md#global-teardown-hook) for the contract and examples.

The Playwright configuration should only be created this way to ensure compatibility with Scout functionality. For configuration verification, we use a marker `VALID_CONFIG_MARKER`, and Scout will throw an error if the configuration is invalid.

#### Fixtures

The `fixtures/scope` directory contains core Scout capabilities required for testing the majority of Kibana plugins. [Fixtures](https://playwright.dev/docs/test-fixtures) can be scoped to either `test` or `worker`. Scope decides when to init a new fixture instance: once per worker or for every test function. It is important to choose the correct scope to keep test execution optimally fast: if **a new instance is not needed for every test**, the fixture should be scoped to **worker**. Otherwise, it should be scoped to **test**.

**Core `worker` scoped fixtures:**

- `log`
- `config`
- `esClient`
- `kbnClient`
- `esArchiver`
- `samlAuth`
- `linkedProject` (Cross-Project Search only -- provides `esClient` and `esArchiver` for the linked cluster)

Synthetic APM / logs / infra data via [`@kbn/synthtrace`](https://github.com/elastic/kibana/tree/main/src/platform/packages/shared/kbn-synthtrace) is **not** part of `@kbn/scout`. Use the optional add-on [`@kbn/scout-synthtrace`](../kbn-scout-synthtrace/README.md) and merge its Playwright fixtures where you need `apmSynthtraceEsClient`, `infraSynthtraceEsClient`, or `logsSynthtraceEsClient`. `@kbn/scout-oblt`, `@kbn/scout-search`, and `@kbn/scout-security` do not bundle or re-export it.

#### Optional: wiring Synthtrace

1. **Register the dependency** in your plugin or package `tsconfig.json` (`kbn_references`), then run Moon regeneration if your project uses it:

```jsonc
"kbn_references": [
  "@kbn/scout",
  "@kbn/scout-synthtrace"
]
```

For Observability plugins that normally use `@kbn/scout-oblt`, include both `@kbn/scout-oblt` and `@kbn/scout-synthtrace`.

2. **UI tests (platform)** — merge `synthtraceFixture` into the Scout `test` object, then extend with your plugin fixtures. Use `mergeTests` from `@kbn/scout` (not `playwright/test`) so Scout lint rules stay satisfied:

```ts
// e.g. test/scout/ui/fixtures/index.ts
import type { ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout';
import { mergeTests, test as scoutTest } from '@kbn/scout';
import type { SynthtraceFixture } from '@kbn/scout-synthtrace';
import { synthtraceFixture } from '@kbn/scout-synthtrace';

const base = mergeTests(scoutTest, synthtraceFixture);

export const test = base.extend<MyTestFixtures, ScoutWorkerFixtures & SynthtraceFixture>({
  // …plugin-specific fixtures
});
```

Specs should import `test` from your **local** `fixtures` entry (so they see synthtrace), `tags` from `@kbn/scout`, and `expect` from `@kbn/scout/ui`.

3. **Parallel / `spaceTest`** — same pattern with `spaceTest` from `@kbn/scout`:

```ts
import { mergeTests, spaceTest as scoutSpaceTest } from '@kbn/scout';
import { synthtraceFixture } from '@kbn/scout-synthtrace';

export const spaceTest = mergeTests(scoutSpaceTest, synthtraceFixture).extend(/* … */);
```

4. **Observability (`@kbn/scout-oblt`)** — merge `synthtraceFixture` with the Oblt `test` (or `spaceTest`) you already extend:

```ts
import type { ScoutPage, ScoutTestFixtures, ScoutWorkerFixtures } from '@kbn/scout-oblt';
import { mergeTests, test as obltTest } from '@kbn/scout-oblt';
import type { SynthtraceFixture } from '@kbn/scout-synthtrace';
import { synthtraceFixture } from '@kbn/scout-synthtrace';

const base = mergeTests(obltTest, synthtraceFixture);

export const test = base.extend<MyTestFixtures, ScoutWorkerFixtures & SynthtraceFixture>({
  // …
});
```

Import `test` from `../fixtures` (or your fixtures barrel) in specs that need synthtrace clients; keep importing `tags` from `@kbn/scout-oblt` if you use Oblt tags.

5. **Parallel `global.setup.ts`** — `@kbn/scout`’s `globalSetupHook` does not include synthtrace. Either use the pre-merged helper from `@kbn/scout-synthtrace`, or merge manually:

```ts
// Option A — equivalent worker stack (core + esArchiver + synthtrace + apiServices)
import { globalSetupHookWithSynthtrace } from '@kbn/scout-synthtrace';

globalSetupHookWithSynthtrace('Load data', async ({ logsSynthtraceEsClient, esArchiver, log }) => {
  await logsSynthtraceEsClient.clean();
  // …
});
```

```ts
// Option B — you already use a wrapper hook (e.g. @kbn/scout-oblt globalSetupHook)
import { mergeTests, globalSetupHook as obltGlobalSetupHook } from '@kbn/scout-oblt';
import { synthtraceFixture } from '@kbn/scout-synthtrace';

const globalSetupHook = mergeTests(obltGlobalSetupHook, synthtraceFixture);

globalSetupHook('Load data', async ({ apmSynthtraceEsClient, log }) => {
  // …
});
```

6. **Setup only (no synthtrace in `test` fixtures)** — if you only need clients inside global setup, import `getSynthtraceClient` from `@kbn/scout-synthtrace` and call it with `esClient`, `log`, `config`, and optional `kbnUrl` (see that package’s README). You do not need to merge `synthtraceFixture` into `test` unless specs use the `*SynthtraceEsClient` fixtures directly.

More detail and edge cases: [kbn-scout-synthtrace README](../kbn-scout-synthtrace/README.md).

```ts
test.beforeAll(async ({ kbnClient }) => {
  await kbnClient.importExport.load(testData.KBN_ARCHIVES.ECOMMERCE);
});
```

**Core `test` scoped fixtures:**

- `browserAuth`
- `pageObjects`
- `page`

```ts
test.beforeEach(async ({ browserAuth }) => {
  await browserAuth.loginAsViewer();
});
```

If a new fixture depends on a fixture with a `test` scope, it must also be `test` scoped.

#### Global Hooks and Test Utilities

The `global_hooks` directory contains setup and teardown logic that applies globally across test executions. It is a crucial feature for parallel tests, as it is required to ingest Elasticsearch data before any test runs. The `test` directory provides test-specific utilities, while `types` contains TypeScript type definitions. The `utils` directory includes various utility functions for test execution.

#### Page Objects

The `page_objects` directory contains all the Page Objects that represent Platform core functionality such as Discover, Dashboard, Index Management, etc.

##### Where should a Page Object live?

`@kbn/scout` is a critical package for Scout: any change to it triggers a full Scout test run. To keep CI fast, only add Page Objects here when they are shared across plugins. Use the following guidance to decide where a Page Object belongs:

- If it is used by a single plugin, keep it in that plugin under `test/scout/ui/fixtures/page_objects/` and register it locally (see ["Registering a plugin-local Page Object"](#registering-a-plugin-local-page-object)). Changes are then scoped to that plugin's tests instead of the whole suite.
- If it is used by a few plugins that already depend on the owning plugin, keep it in the owning plugin and import it from the others as a test helper (see ["Reusing a Page Object from another plugin"](#reusing-a-page-object-from-another-plugin)). This applies to a screen or feature a single plugin owns. A shared Kibana **component** (rendered by two or more plugins, such as the search bar's saved query menu) is different: it belongs in `@kbn/scout` even with only one consumer today, per the placement policy linked below, because moving it into the first consuming plugin makes that plugin the de facto owner and the next consumer copies it.
- If it represents a core Platform surface with no natural owner (Discover, Dashboard, etc.), add it here so other teams can reuse it.

For the full rules (three tiers, shared vs solution vs plugin-local, frozen fixture keys) see the [placement policy](../../../../../docs/extend/testing/page-objects.md#scout-page-objects-placement).

Page Objects must be registered with the `createLazyPageObject` function, which guarantees its instance is lazy-initialized. This way, we can have all the page objects available in the test context, but only the ones that are called will be actually initialized:

```ts
export function createCorePageObjects(page: ScoutPage): PageObjects {
  return {
    dashboard: createLazyPageObject(DashboardApp, page),
    discover: createLazyPageObject(DiscoverApp, page),
    // Add new page objects here
  };
}
```

All registered Page Objects are available via the `pageObjects` fixture:

```ts
test.beforeEach(async ({ pageObjects }) => {
  await pageObjects.discover.goto({ queryMode: 'classic' });
});
```

###### Registering a plugin-local Page Object

For a Page Object used by a single plugin, keep it next to the tests in `test/scout/ui/fixtures/page_objects/` and extend the base `test` (or `spaceTest`) to add it to the `pageObjects` fixture:

```ts
import type { PageObjects, ScoutParallelTestFixtures, ScoutParallelWorkerFixtures } from '@kbn/scout';
import { spaceTest as spaceBaseTest, createLazyPageObject } from '@kbn/scout';
import { MyPluginPage } from './page_objects';

export interface MyPluginTestFixtures extends ScoutParallelTestFixtures {
  pageObjects: PageObjects & { myPluginPage: MyPluginPage };
}

export const spaceTest = spaceBaseTest.extend<MyPluginTestFixtures, ScoutParallelWorkerFixtures>({
  pageObjects: async ({ pageObjects, page }, use) => {
    await use({
      ...pageObjects,
      myPluginPage: createLazyPageObject(MyPluginPage, page),
    });
  },
});
```

Tests then import `spaceTest` (or `test`) from the plugin's own fixtures instead of `@kbn/scout`.

###### Reusing a Page Object from another plugin

When a Page Object is owned by one plugin but needed by another that already depends on it, keep it in the owning plugin and import it as a test helper, rather than moving it to `@kbn/scout`. Two prerequisites:

1. The owning plugin exports the Page Object from its `page_objects` barrel, e.g. `unified_search/test/scout/ui/fixtures/page_objects/index.ts`:

```ts
export { SavedQueryManagementMenu } from './saved_query_management_menu';
export type { SaveQueryOptions } from './saved_query_management_menu';
```

2. The consuming plugin already lists the owner in its `tsconfig.json` `kbn_references` (true whenever there is a real plugin dependency, e.g. `discover` → `@kbn/unified-search-plugin`).

The consumer then imports the Page Object via the owner's `@kbn/<plugin>` subpath and registers it on its own `pageObjects` fixture:

```ts
import type {
  PageObjects,
  ScoutParallelTestFixtures,
  ScoutParallelWorkerFixtures,
} from '@kbn/scout';
import { spaceTest as spaceBaseTest, createLazyPageObject } from '@kbn/scout';
// Page Object owned by the unified_search plugin, reused here as a test helper:
import { SavedQueryManagementMenu } from '@kbn/unified-search-plugin/test/scout/ui/fixtures/page_objects';

export interface DiscoverTestFixtures extends ScoutParallelTestFixtures {
  pageObjects: PageObjects & {
    savedQueryManagementMenu: SavedQueryManagementMenu;
  };
}

export const spaceTest = spaceBaseTest.extend<DiscoverTestFixtures, ScoutParallelWorkerFixtures>({
  pageObjects: async ({ pageObjects, page }, use) => {
    await use({
      ...pageObjects,
      savedQueryManagementMenu: createLazyPageObject(SavedQueryManagementMenu, page),
    });
  },
});
```

6. **src/servers/**

Here we have logic to start Kibana and Elasticsearch servers using `kbn-test` functionality in Scout flavor. The instance of the `Config` class is passed to start servers for the specific deployment type. The `flags.ts` file contains server-related command-line flags and options. The `loadServersConfig` function not only returns a `kbn-test` compatible config instance, but also converts it to `ScoutServiceConfig` format and saves it on disk to `./scout/servers/local.json` in the Kibana root directory. Scout `config` fixture reads it and exposes it to UI tests.

### Test Tags

Tags come from the `tags` export of `@kbn/scout` and drive both **test discovery** (which configs CI schedules) and **test execution** (which tests actually run). There are two kinds.

#### Test target tags

These select the deployments a test runs on. Every test needs at least one of them, otherwise it is never discovered:

```ts
import { test, tags } from '@kbn/scout';

test.describe('My test suite', { tag: tags.deploymentAgnostic }, () => {
  // ...
});
```

Available sets include `tags.stateful.classic`, `tags.serverless.search`, `tags.serverless.observability.complete`, `tags.deploymentAgnostic` and `tags.performance`. Each expands to `@<location>-<arch>-<domain>` tags such as `@local-stateful-classic`.

#### Limit tags

Limit tags **narrow** an existing test target selection based on **test target attributes** — properties of the environment the tests will run in. They never replace a test target tag; a test carrying only limit tags is rejected at runtime.

The format is `@limit/<selection-method>-<target-attr>`:

| Selection method | Description                                    |
| ---------------- | ---------------------------------------------- |
| `only`           | Run the test only if the attribute is present  |
| `except`         | Run the test only if the attribute is _absent_ |

| Target attribute | Description                             |
| ---------------- | --------------------------------------- |
| `fips`           | Kibana is running with FIPS-mode enabled |

A test without any limit tag is attribute-agnostic and runs in both cases.

```ts
import { test, tags } from '@kbn/scout';

// Only runs against a FIPS-enabled Kibana
test.describe(
  'FIPS-specific behavior',
  { tag: [...tags.deploymentAgnostic, tags.limit.only.fips] },
  () => {
    // ...
  }
);

// Never runs against a FIPS-enabled Kibana
test.describe(
  'relies on a non-FIPS-approved algorithm',
  { tag: [...tags.deploymentAgnostic, tags.limit.except.fips] },
  () => {
    // ...
  }
);
```

Tagging a single test works the same way: `test('...', { tag: [tags.limit.only.fips] }, ...)` — the test target tag can come from the enclosing `describe`.

Two limit tags for the same attribute (`tags.limit.only.fips` **and** `tags.limit.except.fips`) is rejected: such a test could never run. Limit tags on their own are rejected too, for the same reason — they narrow a target selection rather than being one.

All tag rules live in one place, `testTags.findIssues()` in `@kbn/scout-info`, and are applied twice:

- the `validateTags` fixture applies all of them to every UI test that runs;
- `scout discover-playwright-configs --validate` (which CI runs on every pull request) applies them to the committed manifests. A test without a selection tag, or with conflicting limits, is filtered out before it ever executes, so the fixture alone would never see it. Tags outside Scout's vocabulary are not rejected here: API tests have never been tag-validated, and Playwright turns `@words` in test titles into tags.

#### Declaring target attributes

Target attributes are never auto-detected — whoever starts a test distribution or test run declares them, via a CLI flag or the equivalent environment variable:

```bash
# Distribution
node scripts/scout create-test-tracks --testTarget local-stateful-classic --targetAttribute fips
node scripts/scout discover-playwright-configs --target local --targetAttribute fips --save

# Execution
node scripts/scout run-tests --arch stateful --domain classic --targetAttribute fips \
  --config <plugin-path>/test/scout/ui/playwright.config.ts

# Or, for any of the above
export SCOUT_TARGET_ATTRIBUTES=fips
```

`--targetAttribute` is repeatable and accepts comma-separated values; it falls back to `SCOUT_TARGET_ATTRIBUTES` when omitted. With no attributes declared, `@limit/only-*` tests are excluded and `@limit/except-*` tests run.

On CI, `.buildkite/scripts/common/env.sh` exports `SCOUT_TARGET_ATTRIBUTES=fips` whenever FIPS mode is enabled for the build (`TEST_ENABLE_FIPS_VERSION` or a `ci:enable-fips-140-*-agent` PR label), and the Scout test-run builder passes `--targetAttribute fips` to the distribution commands.

Limits are applied the same way test targets are: as a Playwright `--grep-invert` next to the `--grep` that selects the target. `scout run-tests` builds it from the declared attributes; CI lanes, which call the Playwright binary directly, receive the one `create-test-tracks` built for their track. A plain `playwright test` applies neither, so it runs every test regardless of target or limit — which is also what lets committed test config manifests (`**/test/scout/.meta/*.json`) record every test with its raw tags.

#### Subset tags

Subset tags mark a test as part of a named slice of the suite that some pipeline runs, so that pipeline can ask for just that slice. The format is `@subset/<name>`:

| Subset        | Description                                                      |
| ------------- | ---------------------------------------------------------------- |
| `stagingGate` | Runs against a build candidate on Staging, before it is promoted |

Unlike a limit tag, a subset tag is **additive**: it only matters to a run that asks for the subset by name. Adding one never takes the test out of the PR or on-merge runs it takes part in today.

```ts
import { test, tags } from '@kbn/scout';

test.describe(
  'build candidate smoke test',
  { tag: [...tags.deploymentAgnostic, tags.subset.stagingGate] },
  () => {
    // ...
  }
);
```

Like limits, a subset narrows a target selection rather than being one, so a test carrying only a subset tag is rejected. The two combine with an "and": a run asking for `stagingGate` against a non-FIPS target skips a test tagged `@subset/stagingGate` **and** `@limit/only-fips`.

Asking for a subset is a single `--subset <name>`, on both the discovery and the execution side:

```bash
# Discovery: only report configs that hold a test in the subset
node scripts/scout discover-playwright-configs --target ech --subset stagingGate --save

# Execution: run only the tests in the subset
node scripts/scout run-tests --location cloud --arch stateful --domain classic \
  --subset stagingGate --config <plugin-path>/test/scout/ui/playwright.config.ts
```

Omitting the flag changes nothing, which is why existing pipelines are unaffected. With it, the target tag and the subset tag are composed into the one `--grep` Playwright accepts, so a test needs both to run. Configs left without a runnable test drop out of discovery entirely, so a pipeline that creates a deployment per config does not create one that would run nothing.

Adding a new subset means adding its name to `SCOUT_TEST_SUBSET_VALUES` in `@kbn/scout-info` and its tag to `tags.subset`; tagging tests for an existing subset touches only the test files.

#### Target attributes in test events and runtime statistics

Every Scout test event records the attributes its run was executed under as `test_run.target.attributes`. `scout update-test-config-stats` groups runtime statistics by that attribute set, and `scout create-test-tracks` prefers statistics gathered under the attributes the lane is about to run with — a FIPS run is not a useful runtime prediction for a non-FIPS one, and vice versa.

When an attribute has no history, lane packing falls back to statistics measured without attributes (logging a warning) rather than to a full-lane estimate per config. Attribute history is slow to appear — the attribute-carrying pipelines run daily rather than per commit, and `update-test-config-stats` looks at one pipeline at a time — so this fallback is the normal state for a while after a new attribute is introduced, not a rare edge case.

The `test_run.target.attributes` mapping ships with the code. `scout initialize-report-datastream` applies it explicitly; failing that, the first event carrying the field creates it dynamically. Until either happens the column does not exist, and `update-test-config-stats` logs a warning and falls back to attribute-blind statistics rather than failing.

#### Published runtime statistics

`scout export-test-config-stats --outputDir <dir>` writes the runtime statistics of every pipeline that reported Scout runs in the past 7 days (`--lookbackDays`) to `<dir>/<pipeline slug>.json`, one `update-test-config-stats` result per pipeline. It fails rather than writing nothing when no pipeline reported runs.

On CI, the 3-hourly `kibana-batch-testing` build publishes them to `gs://kibana-ci-scout-metadata/test_config_stats/` (`.buildkite/scripts/steps/test/scout/publish_test_config_stats.sh`), so they can be baked into the CI agent images. The upload mirrors the directory, so pipelines that stop reporting are removed. When the export fails, including on partial results from Elasticsearch, nothing is uploaded: the published stats stay as they were and the step soft-fails, so the batch build's test results are unaffected. Each file records when it was generated as `lastUpdated`, since copies lose their file modification time.

#### Target branch in test events

Every Scout test event records the branch its build targets as `buildkite.target_branch`: the pull request's or merge queue's target branch, or the build's own branch (`buildkite.branch`) otherwise. On pull request and merge queue builds `buildkite.branch` is the source or a temporary branch, so `target_branch` is the one to group runs by.

On pull request builds, `buildkite.merge_base_timestamp` records the commit time of the merge base between the PR and its target branch. Scout omits the field when Buildkite cannot determine the timestamp.

#### Test run scope in test events

Every Scout test event records why its run was started as `test_run.scope`, read from `SCOUT_TEST_RUN_SCOPE` (`unknown` when unset). On CI, each pipeline that reports test events sets it in its pipeline resource definition (`.buildkite/pipeline-resource-definitions/`), e.g. `pull-request`, `on-merge` or `batch-daily-ipv6`. It is reporting metadata only, used to filter test events after ingestion; it never affects which tests run or how.

#### Elastic Cloud target in test events

Test events from a run against Elastic Cloud record which serverless project or hosted deployment it used under `test_run.target.elastic_cloud`: `project.id`, `deployment.id`, `region` and `environment`, read from `SCOUT_TARGET_ELASTIC_CLOUD_PROJECT_ID`, `SCOUT_TARGET_ELASTIC_CLOUD_DEPLOYMENT_ID`, `SCOUT_TARGET_ELASTIC_CLOUD_REGION` and `SCOUT_TARGET_ELASTIC_CLOUD_ENVIRONMENT`. The pipeline that creates the project or deployment sets them, so that a failure can be traced to the project's own logs. The field is absent when neither ID is set.

### Test Types and Directory Structure

Scout supports two distinct types of tests: UI and API, each with their own directory structure and import patterns:

##### Auditing page object usage

`node scripts/scout audit` prints, for every `pageObjects.<key>` in this package, how many files and which modules use it. It walks each `.ts` file under `test/scout*` and the solution Scout packages with the TypeScript compiler, so it counts property access and destructuring and ignores comments and strings. Import graph tools cannot do this because page objects are Proxy fixtures, not imports.

It also reports exported class names that appear in more than one Scout module (the FTR duplication pattern), and compares every custom server config set against the default: sets with identical or subset differences could be merged, and sets whose only differences are runtime updatable settings (`feature_flags.overrides`, or keys a plugin declares in `dynamicConfig`) could use `apiServices.core.settings()` instead of booting their own servers. `--format text` prints only the findings with the reason for each, in a form that reads well in Slack. The default JSON is for tooling.

A shared page object the owners reviewed and want to keep in `@kbn/scout` goes in `REVIEWED_PAGE_OBJECTS` in `src/cli/audit.ts` with the reason, and the census leaves it out. The duplicate class name check reports a name only when the classes also share most of their member names, a name collision between unrelated page objects is not a copy.

A config set that must stay separate on purpose (for example its tests change the license or need a clean cluster) goes in `MUST_STAY_SEPARATE` in `src/cli/audit_config_sets.ts` with the reason. The audit skips it, so it is not suggested for merging again. The audit also ignores config sets that CI does not run (every test config of the set is in `excluded_configs` of `.buildkite/scout_ci_config.yml`, or the set has no test config), since they cost no lane. A suite directory selects one config set for every target its tests run on, so the audit only suggests moving tests to another set when that set has a matching config for every config file of theirs. A set that is covered on stateful but also runs on a serverless project the other set has no config for is not reported, and it is reported again once that config exists.

Run it by hand when you add, move, or remove a page object or a config set. A scheduled Buildkite pipeline (`kibana / scout / quality-audit`) also runs it on the 1st and 15th of each month and posts a summary to `#kibana-scout-stats`, with the full report in the build annotation. Read the output against the placement policy above. The command reports facts only, it does not decide.

The audit is a set of small functions in `src/cli/audit.ts` and `src/cli/audit_config_sets.ts` so the same facts can feed a scheduled run and the `scout-best-practices-reviewer` skill on every PR. To add a check, add a function that returns facts, include it in the report, and give it a section in `formatAuditReportForSlack`.

#### Setting up Test Directory

To get started with Scout testing for your plugin, you need to create the appropriate directory structure in your plugin's root directory:

```
your-plugin/
├── test/
│   └── scout/
│       ├── ui/
│       │   ├── playwright.config.ts
│       │   ├── parallel.playwright.config.ts
│       │   └── parallel_tests/               # Your UI test specs (*.spec.ts), that are run in parallel
│       │   └── tests/                        # Your UI test specs (*.spec.ts), that are run sequentially
│       ├── api/
│       │   ├── playwright.config.ts
│       │   └── tests/                        # Your API test specs (*.spec.ts), that are run sequentially
│       └── common/                           # For shared code across UI and API tests
│           ├── constants.ts
│           └── fixtures/
```

#### UI Tests

UI tests are designed for browser-based integration testing and provide access to browser fixtures like `page`, `pageObjects`, and `browserAuth`.

**Test Imports for UI Testing:**

```ts
import { expect } from '@kbn/scout/ui';

// For sequential UI tests
import { test } from '@kbn/scout';

// For parallel UI tests that can be space-isolated
import { spaceTest as test } from '@kbn/scout';
```

**When to use each:**

- **`spaceTest`**: Use for parallel tests that can be isolated by Kibana spaces, allowing faster execution
- **`test`**: Use for sequential tests that cannot run in parallel

If you need **synthtrace** worker fixtures (`apmSynthtraceEsClient`, `logsSynthtraceEsClient`, etc.), add `@kbn/scout-synthtrace` and follow [Optional: wiring Synthtrace](#optional-wiring-synthtrace) under **Fixtures** above—your specs should import `test` from a local `fixtures` module that merges `synthtraceFixture`, not directly from `@kbn/scout` alone.

**Example UI Test:**

```ts
import { spaceTest as test } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

test('should display dashboard', async ({ pageObjects, page }) => {
  await pageObjects.dashboard.goto();
  await expect(page.testSubj.locator('dashboardLandingPage')).toBeVisible();
});
```

#### API Tests

API tests are designed for server-side testing and provide fixtures focused on API interactions without browser-related fixtures.

**Test Import for API Testing:**

```ts
// For API integration tests (server-side only, no browser fixtures)
import { apiTest as test } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
```

**Example API Test:**

```ts
import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

apiTest('POST api/painless_lab/execute is disabled', async ({ apiClient, log }) => {
  const response = await apiClient.post('api/painless_lab/execute', {
    headers: {
      ...COMMON_HEADERS,
      ...adminApiCredentials.apiKeyHeader,
    },
    responseType: 'json',
    body: TEST_INPUT.script,
  });
  expect(response.statusCode).toBe(404);
});
```

**Key Differences:**

- **UI tests** include browser fixtures (`page`, `pageObjects`, `browserAuth`) for UI interactions
- **API tests** exclude browser fixtures and focus on server-side operations (`kbnClient`, `esClient`, `log`, etc.)

#### Testing Guidelines for Plugin Development

When writing tests for your plugin, consider the following guidelines to ensure comprehensive coverage:

**Focus on Plugin Functionality:**

- Tests should primarily cover the specific functionality exposed by your plugin
- Focus on plugin-specific user workflows, configurations, and integrations

**API Testing Coverage:**

- Test all API endpoints exposed by your plugin
- Verify endpoints work correctly in both **serverless** and **stateful** deployments
- Include tests for scenarios where functionality should be **disabled** or **restricted**
- Test different user roles and permissions for your endpoints
- Cover both success and error scenarios (validation, authentication, authorization failures)

### How to Use

Day to day, [`scout pick`](#picking-tests-interactively) is the shortest path to a running test: it
asks what to run and takes care of the servers. The sections below cover the commands it builds on
and the setup they need.

Scout uses Playwright's [projects concept](https://playwright.dev/docs/test-projects) to define the environment where tests are executed. The following projects are supported:

- **`local`**: Tests are executed against servers started locally. Configuration is auto-generated by Scout and saved to `KIBANA_REPO_ROOT/.scout/servers/local.json`.
- **`ech`**: Tests are executed against a Stateful deployment created in Elastic Cloud. Configuration is **manually** defined in `KIBANA_REPO_ROOT/.scout/servers/cloud_ech.json`.

```json
{
  "serverless": false,
  "isCloud": true,
  "cloudHostName": "elastic_cloud_hostname_qa_staging_prod",
  "cloudUsersFilePath": "/path_to_your_cloud_users/role_users.json",
  "hosts": {
    "kibana": "https://my.cloud.deployment.kb.co",
    "elasticsearch": "https://my.cloud.deployment.es.co"
  },
  "auth": {
    "username": "deployment_username",
    "password": "deployment_password"
  }
}
```

Custom roles (`custom_role_worker_<n>`) can't be assigned to Cloud users on ECH. If the deployment has a SAML realm that trusts Kibana's mock IdP (QAF adds one named `qaf` with `--add-custom-saml-realm`), set `"customSamlProviderName": "qaf"` and custom roles log in through it. Predefined roles still use the users from `cloudUsersFilePath`.

- **`mki`**: Tests are executed against a Serverless project created in Elastic Cloud (MKI). Configuration is **manually** defined in `KIBANA_REPO_ROOT/.scout/servers/cloud_mki.json`.

```json
{
  "serverless": true,
  "projectType": "es",
  "isCloud": true,
  "cloudHostName": "elastic_cloud_hostname_qa_staging_prod",
  "cloudUsersFilePath": "/path_to_your_cloud_users/role_users.json",
  "hosts": {
    "kibana": "https://my.es.project.kb.co",
    "elasticsearch": "https://my.es.project.es.co"
  },
  "auth": {
    "username": "operator_username",
    "password": "operator_password"
  }
}
```

For `security` and `oblt` MKI projects, `productTier` is **required** (one of `complete | essentials | logs_essentials | search_ai_lake`). Example for an Observability "logs essentials" project:

```json
{
  "serverless": true,
  "projectType": "oblt",
  "productTier": "logs_essentials",
  "isCloud": true,
  "cloudHostName": "elastic_cloud_hostname_qa_staging_prod",
  "cloudUsersFilePath": "/path_to_your_cloud_users/role_users.json",
  "hosts": {
    "kibana": "https://my.oblt.project.kb.co",
    "elasticsearch": "https://my.oblt.project.es.co"
  },
  "auth": {
    "username": "operator_username",
    "password": "operator_password"
  }
}
```

#### Cloud config validation

`cloud_ech.json` and `cloud_mki.json` are validated when Scout loads them; errors are reported in a single message with the file path and `'<field>'` paths. Use the examples above as the source of truth for required fields. A few rules worth calling out:

- `projectType` (serverless only) must be one of `es | oblt | security | vectordb`.
- Stateful configs (`serverless: false`) must not set `projectType`, `productTier`, `organizationId`, or `linkedProject`.
- `license` is optional and defaults to `"trial"`.
- `customSamlProviderName` is only allowed in `cloud_ech.json`.
- You don't need to set `uiam` or `http2` — Scout manages them; the schema rejects inconsistent values.

#### Starting Servers Only

To start the servers locally without running tests, use the following command:

```bash
node scripts/scout start-server --arch <arch> --domain <domain>
```

- **`--arch`**: `stateful` or `serverless`.
- **`--domain`**: e.g. `classic`, `search`, `observability_complete`, `security_complete`. Use `node scripts/scout start-server --help` for the full list.
- **`--preserveEsData`**: Reuse existing serverless ES object store data on startup instead of cleaning it (useful when restarting after crashes).
- **Rspack HMR**: Disabled by default. Set `KBN_HMR=true` before starting the servers to enable it.

This command is useful for manual testing or running tests via an IDE.

#### Cross Project Search (CPS) Support

Scout supports testing Cross Project Search by starting a second ("linked") Elasticsearch cluster alongside the origin. The linked cluster runs on a separate port, shares the same UIAM identity provider as the origin, and is intended exclusively for **reading data from** -- it has no Kibana instance.

Important: When running tests locally, make sure your Docker Memory Allocation resources are set to **15 GB RAM** or above.

To start servers with CPS enabled, use the `cps_local` server config set:

```bash
node scripts/scout start-server --arch serverless --domain security_complete --serverConfigSet cps_local
```

This starts:

- **Origin ES cluster** (3 nodes, port `9220`) with UIAM
- **Linked ES cluster** (3 nodes, port `9230`) connected to the same UIAM
- **Kibana** (port `5620`)

The linked cluster port is derived from the origin ES port plus `LINKED_CLUSTER_PORT_OFFSET` (defined in `kbn-es`). If the origin port changes, the linked port adjusts automatically via the config set.

**Ingesting data into the linked cluster**

Use the `linkedProject` worker fixture in your tests:

```ts
import { test } from '@kbn/scout';

test.beforeAll(async ({ linkedProject }) => {
  // Load data archive into the linked ES cluster
  await linkedProject.esArchiver.loadIfNeeded('path/to/data/archive');
});

test('query across projects', async ({ linkedProject, page }) => {
  // Access the linked ES client directly if needed
  const result = await linkedProject.esClient.search({ index: 'my-index' });
  // ...
});
```

The `linkedProject` fixture provides:

- `esArchiver` -- data-only archiver that rejects `.kibana*` indices (use `kbnArchiver` for saved objects)
- `esClient` -- Elasticsearch client connected to the linked cluster

#### HTTP/2 Mode

Scout can start Kibana with **HTTP/2 over TLS** enabled. From 9.0 onward Kibana defaults to HTTP/2 whenever TLS is configured, so production-like deployments increasingly run on HTTP/2 rather than HTTP/1.1. Some behaviors differ between the two protocols (e.g. search strategies and other streaming response paths), so use this mode to validate plugin behavior under HTTP/2 or to reproduce TLS-only issues locally.

Enable it via the `http2` server config set; tests don't need any changes.

```bash
node scripts/scout start-server --arch stateful --domain classic --serverConfigSet http2
node scripts/playwright test --config <plugin-path>/test/scout/ui/playwright.config.ts --project local
```

Supported `--arch`/`--domain` combinations are the ones defined under `src/servers/configs/config_sets/http2/`.

#### Picking Tests Interactively

`scout pick` is the quickest way to run tests while you work on them. It asks what to run, finds
or starts the servers for it, and stays open so you can rerun without retyping anything:

```bash
node scripts/scout pick
```

It opens with the entry points you are most likely to want:

- **Run last** -- repeat the previous run, config, specs and target included.
- **Changed tests** -- the Scout configs covering the specs you changed on your branch or haven't
  committed yet. Only `*.spec.ts` counts: a page object, fixture or es_archive can be imported from
  any module, so which specs a change to one affects can't be told from its path. Change one and
  pick the config yourself.
- **A pinned config** -- the configs you marked as yours on first use.
- **Find another config** -- search all Scout configs by group, module and path.
- **Remove pinned configs** -- unpin the ones you no longer use. Configs are pinned when you
  pick them.

Then it asks what to run from that config (changed specs, the whole config, or specs you pick), on
which test target, and how to get the servers.

Only targets the chosen specs actually declare are offered, so a run can't come back with
`No tests found` -- a config's own targets are the union over all of its tests, and a single spec
usually declares fewer. Targets that run some but not all of the chosen specs say so:

```
? Target  type to filter
❯ stateful · classic
  serverless · search      only 1 of 2 specs
```

Tags come from the committed test config manifests (`**/test/scout/.meta/*.json`), which a
scheduled job keeps up to date. Editing a spec doesn't discard them, since tags change far less
often than test bodies. A spec the manifests don't list at all, a new one for instance, can't be
narrowed: every target of the config is offered with a warning, and configs with no manifest are
marked `no manifest yet` in the lists.

There are two ways to get the servers:

- **Start them in another terminal** -- prints the matching `start-server` command and waits. The
  servers stay up between runs, which makes reruns fast, and the tests run through Playwright
  directly.
- **Start them with the tests** -- one `run-tests` call, servers stopped afterwards. Server output
  goes to `.scout/logs/scout_pick.log` so only test results are on screen.

Servers already running for the chosen target are detected and reused, but only once Kibana
answers and only when they were started from this checkout -- a stack that is still booting, or
one belonging to another worktree, is reported rather than used. Servers running for a
*different* target are offered for shutdown first, since they hold the ports the new ones need.

After a run you can rerun the same tests, **rerun only the ones that failed** (with servers kept
running), toggle headed mode and log verbosity, or pick something else. Headed mode and verbosity
are settings there rather than questions, so a run starts with test results only and nothing to
answer. `Esc` goes back a question at a time, `Ctrl+C` stops the tests without closing the session.

In any list: type to filter, `↑`/`↓` to move, `Enter` to confirm, and in multi-select `Space` to
toggle and `Ctrl+A` to select all. In the spec list, the specs you changed are marked `changed`
and start selected, whichever way you got to the config; clearing the whole selection re-asks
rather than quietly running the entire config. Questions with a single answer are skipped, and your settings
carry over to the next run.

Pins, the last run and your settings are stored in `KIBANA_REPO_ROOT/.scout/pick/pins.json`, so they are
per checkout -- a separate git worktree starts with its own pins. The command needs an interactive
terminal and relies on `ps` to find running servers, so it is macOS and Linux only.

#### Running Servers and Tests Locally

To start the servers locally and run tests in one step, use:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic --config <plugin-path>/test/scout/ui/playwright.config.ts
```

To start the servers locally and run a single test file, use:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic --testFiles <plugin-path>/test/scout/ui/tests/your_test_spec.ts
```

To start the servers locally and run a tests sub-directory, use:

```bash
node scripts/scout run-tests --location local --arch stateful --domain classic --testFiles <plugin-path>/test/scout/ui/tests/test_sub_directory
```

- **`--arch`** and **`--domain`**: Specify the test target (e.g. stateful classic, serverless search).
- **`--config`**: Path to the Playwright configuration file for the plugin.

This command starts the required servers and automatically executes the tests using Playwright.

#### Running Tests Separately

If the servers are already running, you can execute tests independently using one of the following methods:

1. **Playwright Plugin in IDE**: Run tests directly within your IDE using Playwright's integration.
2. **Command Line**: Use the following command:

```bash
node scripts/playwright test --config <plugin-path>/test/scout/ui/playwright.config.ts --project local
```

- **`--project`**: Specifies the test target as `local` ( `ech` or `mki` for Cloud targets, see below).

#### Running Tests Against Cloud

To run tests against a Cloud deployment, you can use either the Scout CLI or the Playwright CLI.

**Using Scout CLI:**

```bash
node scripts/scout run-tests \
  --location cloud \
  --arch stateful \
  --domain classic \
  --config <plugin-path>/test/scout/ui/playwright.config.ts
```

```bash
node scripts/scout run-tests \
  --location cloud \
  --arch serverless \
  --domain observability_complete \
  --config <plugin-path>/test/scout/ui/playwright.config.ts
```

- **`--location cloud`**: Run tests against a Cloud deployment (ECH or MKI).

Logging in to Elastic Cloud (`TEST_CLOUD_HOST_NAME`) is a shared endpoint that starts responding
with `429` when many test processes authenticate at once. The Elastic Cloud session token depends
on that hostname and the user credentials only, so it is cached in `data/cloud_sessions` and reused
by every test process started from the same checkout. Set `TEST_CLOUD_SESSION_CACHE_TTL_MINS` to
change the cache lifetime in minutes; the default is 30 minutes and `0` disables the cache. A token
is replaced earlier when Cloud rejects it.
Workers start together and so miss the cache together. To stop them logging in as the same user at
once and rate limiting each other, the login is taken under a lock file next to the cache entries:
one worker logs in while the rest wait and then reuse the session it cached. A worker that cannot
take the lock before its budget runs out logs in anyway.

Only that token is cached, never the Kibana session cookie, so `forceNewSession: true` costs a SAML
handshake and no Elastic Cloud login.

Cloud login retries 429, 5xx, and network failures for up to two minutes, honoring `Retry-After`
when present. A retry is only made when the time left covers an attempt as slow as the slowest one
so far, so the budget is not spent on an attempt that cannot finish. The `ech` and `mki` projects
allow tests 180 seconds (60 seconds for the test plus the two minute login budget), `local` keeps
the 60 second default.

**Using Playwright CLI:**

```bash
node scripts/playwright test \
  --project=ech \
  --grep=stateful-classic \
  --config <plugin-path>/test/scout/ui/playwright.config.ts
```

```bash
node scripts/playwright test \
  --project=mki \
  --grep=serverless-observability_complete \
  --config <plugin-path>/test/scout/ui/playwright.config.ts
```

- **`--project`**: Specifies the test target (`ech` for Stateful or `mki` for Serverless).
- **`--grep`**: Filters tests by tags (e.g., `serverless-search` for Elasticsearch or `serverless-observability_complete` for Observability).

By following these steps, you can efficiently run tests in various environments using Scout.

#### Upgrade tests

An upgrade test checks that state created on a released version still works after an upgrade to the current version. A scenario is one folder with two spec files, in a `test/scout_upgrade` folder of the plugin or package that owns the feature:

```
<plugin-path>/test/scout_upgrade/api/
  playwright.config.ts
  tests/
    snoozed_rule/
      prepare.spec.ts   // runs on the released version and creates the state
      verify.spec.ts    // runs after the upgrade and checks that state
```

What each step is for:

| Step              | Runs on                                  | What you do there                                                                                                                                                                                 |
| ----------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepare.spec.ts` | The released version, before the upgrade | Create the state a user would have before they upgrade, for example a rule, a data view or documents. Assert that it was created. Store what verify needs to find it again, for example its id.    |
| `verify.spec.ts`  | The current version, after the upgrade   | Load what prepare stored. Assert that the state is still there and still works: it can be read, it has the values prepare gave it and it still does its job. Verify does not create the state. |

Both files use the `upgradeTest` test type. Its `upgrade` fixture gives every scenario:

- `upgrade.spaceId`: a Kibana space for this scenario alone. It exists before the first prepare test runs.
- `upgrade.saveRecord(data)`: prepare only. Stores values that exist only at runtime, for example the id of the rule it created. Several calls are merged.
- `upgrade.loadRecord()`: verify only. Returns what prepare stored, so verify can find the same rule after the upgrade. It fails when prepare stored nothing.

The record is the only way to pass values from prepare to verify:

```ts
// prepare.spec.ts
upgradeTest('creates a rule', async ({ kbnClient, upgrade }) => {
  const { data } = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: `/s/${upgrade.spaceId}/api/alerting/rule`,
    body: ruleBody,
  });
  upgrade.saveRecord({ ruleId: data.id });
});

// verify.spec.ts
upgradeTest('the rule is still there', async ({ kbnClient, upgrade }) => {
  const { ruleId } = upgrade.loadRecord<{ ruleId: string }>();
  // ...
});
```

Run the scenarios of a config with a real upgrade on your machine:

```bash
node scripts/scout run-upgrade-tests \
  --config <plugin-path>/test/scout_upgrade/api/playwright.config.ts
```

The command starts the released Elasticsearch and Kibana, runs every `prepare.spec.ts`, stops both, starts the current version on the same Elasticsearch data and runs every `verify.spec.ts`. It downloads the released Kibana once, or uses the one given with `--baseKibanaInstallDir`. Pass `--kibanaInstallDir` to upgrade to a built distribution and not to Kibana from source.

Around the upgrade the runner checks the stack and keeps its logs:

- After prepare it checks that Elasticsearch is not red and that Kibana is available. An unhealthy stack is not upgraded.
- After the upgrade it waits until the Kibana status API reports available. That means the saved object migrations are done and no core service or plugin, for example task manager, is degraded. When the new version does not start or does not get healthy, the run ends with `upgrade failed`, names what is unhealthy and runs no verify.
- The Elasticsearch and Kibana output of both stacks goes to `.scout/upgrade/logs/old_version` and `.scout/upgrade/logs/new_version` on every run, also on a green one. The runner prints what it finds in the logs of the new version: fatal lines, saved object migration errors and Elasticsearch errors.

Things to know when you write a scenario:

- Prepare and verify are separate processes. Module variables do not survive, so use `upgrade.saveRecord()` and `upgrade.loadRecord()`.
- All scenarios share one cluster. Create your state in `upgrade.spaceId` and only change what your own scenario created.
- Use basic auth (`kbnClient`, `esClient`) in prepare. Scout revokes the API keys it creates when a worker ends, so a rule created with such a key stops working before verify.
- The runner checks that the upgrade happened (newer version, same Elasticsearch cluster). A scenario does not check that.
- A scenario whose prepare passed but whose verify did not run fails the run. A scenario whose prepare failed is reported as such and its verify is skipped.
- Upgrade scenarios are not part of the normal Scout lanes, because one stack cannot run them.

### Contributing

We welcome contributions to improve and extend `kbn-scout`. This guide will help you get started, add new features, and align with existing project standards.

Make sure to run unit tests before opening the PR:

```bash
node scripts/jest --config src/platform/packages/shared/kbn-scout/jest.config.js
```

#### Setting Up the Environment

Ensure you have the latest local copy of the Kibana repository.

Install dependencies by running the following commands:

- `pnpm kbn bootstrap` to install dependencies.
- `node scripts/build_kibana_platform_plugins.js` to build plugins.

Move to the `src/platform/packages/shared/kbn-scout` directory to begin development.

### Adding or Modifying Components

Contributions to shareable `Fixtures`, `API services` and `Page Objects` are highly encouraged to promote reusability, stability, and ease of adoption. Follow these steps:

#### Adding Page Objects

1. **Create a New Page Object:** Add a new file to the `src/playwright/page_objects` directory. For instance:

```ts
export class NewPage {
  constructor(private readonly page: ScoutPage) {}
  // implementation
}
```

2. **Register the Page Object:** Update the index file to include the new Page Object:

```ts
export function createCorePageObjects(page: ScoutPage): PageObjects {
  return {
    ...
    newPage: createLazyPageObject(NewPage, page),
  };
}
```

#### Adding API service

1. **Create a New API service:** Add your service to the `src/platform/packages/shared/kbn-scout/src/playwright/fixtures/scope/worker/apis` directory, organized by functionality (e.g., `/fleet` or `/alerting`). For instance:

```ts
export interface FleetApiService {
  integration: {
    install: (name: string) => Promise<void>;
    delete: (name: string) => Promise<void>;
  };
}

export const getFleetApiHelper = (log: ScoutLogger, kbnClient: KbnClient): FleetApiService => {
  return {
    integration: {
      install: async (name: string) => {
        // implementation
      },
      delete: async (name: string) => {
        // implementation
      },
    },
  };
};
```

2. **Register the API service:** Update the index file to include the new service:

```ts
export const apiServicesFixture = coreWorkerFixtures.extend<
  {},
  { apiServices: ApiServicesFixture }
>({
  apiServices: [
    async ({ kbnClient, log }, use) => {
      const services = {
        // add new service
        fleet: getFleetApiHelper(log, kbnClient),
      };
      ...
  ],
});
```

#### Adding Fixture

1. **Determine Fixture Scope:** Decide if your fixture should apply to the `test` (per-test) or `worker` (per-worker) scope.

2. **Implement the Fixture:** Add the implementation to `src/playwright/fixtures/scope/test` or `src/playwright/fixtures/scope/worker`.

```ts
export const newTestFixture = base.extend<ScoutTestFixtures, ScoutWorkerFixtures>({
  newFixture: async ({}, use) => {
    const myFn = // implementation
      await use(myFn);
    // optionally, cleanup on test completion
  },
});
```

3. **Register the Fixture:** Add the fixture to the appropriate scope:

```ts
export const scoutTestFixtures = mergeTests(coreFixtures, newTestFixture);
```

#### Best Practices

- **Reusable Code:** When creating Page Objects, API services or Fixtures that apply to more than one plugin, ensure they are added to the `kbn-scout` package. Single-consumer Page Objects should instead live in the consuming plugin (see ["Where should a Page Object live?"](#where-should-a-page-object-live)), since any change to `kbn-scout` re-runs the whole Scout suite.
- **Adhere to Existing Structure:** Maintain consistency with the project's architecture.
- **Keep the Scope of Components Clear** When designing test components, keep in mind naming conventions, scope, maintainability and performance.
  - `Page Objects` should focus exclusively on UI interactions (clicking buttons, filling forms, navigating page). They should not make API calls directly.
  - `API Services` should handle server interactions, such as sending API requests and processing responses.
  - `Fixtures` can combine browser interactions with API requests, but they should be used wisely, especially with the `test` scope: a new instance of the fixture is created for **every test block**. If a fixture performs expensive operations (API setup, data ingestion), excessive usage can **slow down** the test suite runtime. Consider using `worker` scope when appropriate to reuse instances across tests within a worker.
- **Add Unit Tests:** Include tests for new logic where applicable, ensuring it works as expected.
- **Playwright documentation:** [Official best practices](https://playwright.dev/docs/best-practices)

### Running tests on CI

#### Enabling tests for execution

Scout is still in active development, which means frequent code changes may sometimes cause test failures. To maintain stability, we currently do not run Scout tests for every PR and encourage teams to limit the number of tests they add for now.

If a test is difficult to stabilize within a reasonable timeframe, we reserve the right to disable it or even all tests for particular plugin.

To manage Scout test execution, we use the `.buildkite/scout_ci_config.yml` file, where Kibana plugins with Scout tests are registered. If you're unsure about the stability of your tests, please add your plugin under the `disabled` section.

You can check whether your plugin is already registered by running:

```bash
node scripts/scout discover-playwright-configs --validate
```

On CI we run Scout tests only for `enabled` plugins:

For PRs, Scout tests run only if there are changes to registered plugins or Scout-related packages.
On merge commits, Scout tests run in a non-blocking mode.

#### Scout exit codes

| Exit code | Description                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| 0         | All tests passed                                                                                              |
| 1         | Missing configuration (e.g. SCOUT_CONFIG_GROUP_KEY and SCOUT_CONFIG_GROUP_TYPE environment variables not set) |
| 2         | No tests in Playwright config                                                                                 |
| 10        | Tests failed                                                                                                  |

#### Test run timeouts

Each Playwright config in a CI lane (`.buildkite/scripts/steps/test/scout/run_test_lane.sh`) is limited by four nested timeouts. The global timeout is the one a slow config should hit: it is the only one that stops a run before the report exists and still produces it.

| Timeout                                                         | Default                          | What happens when it is reached                                                                                                                                                                                                  |
| --------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright `--global-timeout` (`PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS`) | 30 min                           | Playwright interrupts the running test, tears down and writes the reports. Failed specs, and specs that never ran, are re-run on a step retry. Playwright exits with code 1; the lane logs `Timed out for <config>`.                |
| Watchdog (`run_playwright_with_watchdog.ts`)                    | 2 min after the report is written | Playwright wrote its report but did not exit. The watchdog dumps diagnostics and kills it (exit code 124). If all tests passed, the config counts as passed. It does nothing until a report exists.                                |
| Hard cap (`timeout` in `run_test_lane.sh`)                      | global timeout + 10 min          | Playwright is killed without writing a report. It is a backstop for a hung run: after the global timeout Playwright can wait up to 5 min for a stuck worker, then the watchdog allows 2 min, and the cap has to clear both.        |
| Buildkite step `timeout_in_minutes`                             | 60 min                           | Buildkite cancels the whole lane, including server startup and every config in it, with no lane summary.                                                                                                                          |

The global timeout is set in `createPlaywrightConfig`, so every Scout config has it on CI (30 min unless `PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS` says otherwise, 0 turns it off), whichever script starts it. The flaky test runner raises it to 45 min because it repeats tests. The watchdog and the hard cap exist only in `run_test_lane.sh`. The global timeout and the hard cap apply to each config separately, while the step timeout covers the whole lane.

Reports are written when Playwright finishes. A kill (hard cap), an out-of-memory kill or a lost agent still leaves no report.

#### Finding flaky tests

Test events from every framework (Jest, FTR, Cypress and Scout/Playwright) are shipped to the AppEx QA cluster. The `discover-flaky-tests` command aggregates them into a ranked list of flaky and consistently failing tests and stores it under `.scout/flaky_tests.json`:

```bash
# Last 7 days of kibana-on-merge, all frameworks
node scripts/scout discover-flaky-tests

# Include PR builds, widen the window, restrict to Jest and FTR
node scripts/scout discover-flaky-tests --pipelines kibana-on-merge,kibana-pull-request --lookbackDays 14 --frameworks jest,ftr

# Flaky tests only, leaving consistently failing tests out of the report
node scripts/scout discover-flaky-tests --classifications flaky

# Show the 25 worst offenders in the printed summary (the JSON report is bounded by --maxTests)
node scripts/scout discover-flaky-tests --summaryLimit 25
```

The command is read-only and needs `SCOUT_REPORTER_ES_URL` and `SCOUT_REPORTER_ES_API_KEY` (or the matching `--esURL` / `--esAPIKey` flags). Run `node scripts/scout discover-flaky-tests --help` for the full list of thresholds and filters.

### AI prompts to help you migrate from FTR

The `@kbn/scout-info` package contains [AI prompts](https://github.com/elastic/kibana/tree/main/src/platform/packages/private/kbn-scout-info/llms) to help you migrate FTR test files.
