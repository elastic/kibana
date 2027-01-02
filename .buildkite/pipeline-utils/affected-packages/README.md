# Affected Package Detection

Generic utilities for detecting which packages have been affected by changes in a PR, allowing filtering of any files (test configs, build targets, etc.) to only those in affected packages and their downstream dependents.

## CLI Usage

### List Affected Packages

```bash
.buildkite/pipeline-utils/affected-packages/list_affected [options]
```

Each setting is resolved as **CLI flag > environment variable > default**.

**Options:**
- `--deep` - Include downstream dependencies
- `--json` - Output as JSON array (default: one package per line)
- `--merge-base <revision>` - Git revision to compare against
- `--strategy <git|moon>` - Strategy to use
- `--ignore <glob>` - Exclude changed files matching glob from detection (repeatable)
- `--ignore-uncategorized` - (git) Exclude `[uncategorized]` from output when changes are only in files outside any module
- `--help, -h` - Show help message

| Setting           | CLI flag                 | Env var                             | Default        |
|-------------------|--------------------------|-------------------------------------|----------------|
| Strategy          | `--strategy`             | `AFFECTED_STRATEGY`                  | `git`          |
| Downstream        | `--deep`                 | `AFFECTED_DOWNSTREAM`                | `false`        |
| Merge base        | `--merge-base`           | `GITHUB_PR_MERGE_BASE`              | `origin/main`  |
| Ignore            | `--ignore`               | `AFFECTED_IGNORE`                    | —              |
| Ignore uncategorized | `--ignore-uncategorized` | `AFFECTED_IGNORE_UNCATEGORIZED_CHANGES` | `false`     |

**Examples:**

```bash
# List directly affected packages
.buildkite/pipeline-utils/affected-packages/list_affected

# Include downstream dependencies
.buildkite/pipeline-utils/affected-packages/list_affected --deep

# JSON output
.buildkite/pipeline-utils/affected-packages/list_affected --deep --json

# Custom merge base
.buildkite/pipeline-utils/affected-packages/list_affected --merge-base HEAD~10

# Ignore documentation and config changes
.buildkite/pipeline-utils/affected-packages/list_affected --ignore '**/*.md' --ignore '**/*.txt'

# Ignore via environment (comma-separated)
AFFECTED_IGNORE='**/*.md,docs/**' .buildkite/pipeline-utils/affected-packages/list_affected

# Exclude [uncategorized] when only non-module files (scripts, root configs, etc.) changed
.buildkite/pipeline-utils/affected-packages/list_affected --ignore-uncategorized

# Use Moon strategy instead
.buildkite/pipeline-utils/affected-packages/list_affected --strategy moon --deep
```

## Programmatic Usage

### Get Affected Packages

```typescript
import { getAffectedPackages } from '../affected-packages';

const affectedPackages = await getAffectedPackages(
  'main',  // merge base
  {
    strategy: 'git',       // default, can also be 'moon'
    includeDownstream: true,
    ignorePatterns: ['**/*.md', 'docs/**'],
    ignoreUncategorizedChanges: false,
  }
);
// Returns: Set<string> of module IDs (e.g. "@kbn/core", "@kbn/my-plugin")
```

### Filter Files by Affected Packages

```typescript
import { getAffectedPackages, filterFilesByPackages } from '../affected-packages';

// Step 1: Get affected packages (handles all edge cases)
const affectedPackages = await getAffectedPackages(
  process.env.GITHUB_PR_MERGE_BASE
);
// Returns: Set<string> | null
// - Set<string>: affected package IDs
// - null: skip filtering (no merge base/critical files changed)

// Step 2: Filter any file list
const filteredFiles = filterFilesByPackages(
  allFiles,  // Can be test configs, build targets, etc.
  affectedPackages
);
```

### Use Cases

- **Test filtering**: Filter test configs to run only affected tests
- **Linting**: Lint only affected packages
- **Type checking**: Type check only affected packages

## Environment Variables

| Variable                           | Values                          | CLI default  | Programmatic default |
|------------------------------------|---------------------------------|--------------|----------------------|
| `AFFECTED_STRATEGY`                | `git`, `moon`                   | `git`        | `git`                |
| `AFFECTED_DOWNSTREAM`              | `true`, `false`                 | `false`      | `true`               |
| `AFFECTED_IGNORE`                  | comma-separated globs           | —            | —                    |
| `AFFECTED_IGNORE_UNCATEGORIZED_CHANGES` | `true`, `false`            | `false`      | `false`              |
| `GITHUB_PR_MERGE_BASE`             | any git ref                     | `origin/main`| —                    |

## How It Works

### Git Strategy (default)
1. Get changed files via `git diff`
2. Remove files matching any `--ignore` / `AFFECTED_IGNORE` glob patterns
3. Discover modules by scanning `kibana.jsonc` files across the repo
4. Map remaining changed files to modules (longest directory prefix match); files outside any module map to `[uncategorized]`
5. If `--ignore-uncategorized` / `AFFECTED_IGNORE_UNCATEGORIZED_CHANGES` is set, remove `[uncategorized]` from the result
6. Optionally traverse downstream dependency graph (from `tsconfig.json` `kbn_references`)

**Performance**: ~500ms (first call, includes module discovery); subsequent calls use cache

### Moon Strategy
1. Query Moon with `--affected [--downstream deep]`
2. Return affected project IDs

**Performance**: ~5-7 seconds

## PR and merge-queue Jest selective testing

On pull request builds, Jest unit and integration configs are narrowed to affected packages (see `pick_test_group_run_order` in CI stats). Moon's affected tasks are queried for comparison but do not change the scheduled configs. Add the GitHub label `ci:prevent-selective-testing` to run the full Jest suite instead. Touching files listed in `CRITICAL_FILES_JEST_*` in `const.ts` also skips filtering for the relevant test type.

### Moon test tasks

`regenerate_moon_projects` tags projects containing Jest, Jest integration, or Scout configs. Inherited tasks expose config paths through Moon's `@files` token in `moon query tasks`, and CI reads configs from every task carrying a runner tag. Scout configs are split into UI and API tasks by Scout's category directories. The selection helper maps changes inside a Scout test suite to its config and treats shared source or upstream changes as affecting all configs of an affected task. CI compares that list with its current selection and retains its existing per-config sharding. Moon projects cannot be nested, so each config has one owning project.

Jest integration and Scout config tasks are no-ops that expose configs to Moon queries. CI retains the deployment target and shard scheduling for Scout.

Jest unit and integration Moon selection is observational until a separate CI cutover. Critical-file and always-run rules remain in the current scheduler.

Merge-queue builds select Jest unit tests affected by changes since the group's pinned base (`BUILDKITE_MERGE_QUEUE_BASE_COMMIT`), not the live target-branch comparison (`MERGE_QUEUE_MERGE_BASE`). If that base is missing or invalid, or CI cannot determine the comparison range, test selection fails.

### Always-run integration configs

Some integration suites boot a full Kibana and snapshot a *global registry* (rule-type params, connector types, task types, …) populated at runtime by downstream publishers that sit **upstream** of the suite's own package. `includeDownstream` expansion never reaches them, so a publisher-only change can silently skip the snapshot. Configs listed in `ALWAYS_RUN_JEST_INTEGRATION_CONFIGS` (`const.ts`) are re-added after affected-filtering so they run on every PR regardless of the graph. Keep the list tiny — it is a deliberate escape hatch.

Moon models these edges declaratively instead: the `registry-checks` project depends on every plugin tagged as a registry publisher (see `.moon/README.md`). The Actions connector registry suite is modeled there; until Moon selection is authoritative, the always-run list stays in place.

## PR FTR selection

Buildkite validates the comparison range and asks `moon query changed-files --remote` for committed changes, including deleted files and both paths of renames. It sends the full diff to `moon query tasks --project '^ftr$' --affected --downstream deep`. [Moon's FTR tasks](../../../.moon/README.md#ftr) own the input exclusions and project dependencies.

The [task runner](../../scripts/moon_ftr.ts) and the CI picker use the [same manifest resolver](../ci-stats/pick_test_group_run_order/ftr_workloads.ts). A config belongs to a solution only when its manifest domain and path under `x-pack/solutions/<solution>/` agree. Platform suites in solution manifests stay in `ftr:platform`. CI applies the build's channel, architecture and config filters, then groups the selected configs by queue and historical runtime.

- If no workloads are affected, CI verifies that Moon still models every workload before skipping FTR.
- Platform and one affected solution select their combined configs.
- Multiple affected solutions, incomplete results, an empty comparison or a failed Moon query keep full coverage. An explicit `LIMIT_SOLUTIONS` takes precedence over automatic narrowing. The `ci:prevent-selective-testing` label disables selection.

FTR boots Kibana, so the dependency graph cannot capture every runtime interaction. On-merge builds run all eligible configs. The shadow artifact and annotation show what selection would have scheduled.

## Scout selective testing: Moon comparison

`resolve_selective_testing.ts` keeps git selection authoritative and writes the git/Moon comparison to `.scout/code_changes.moon_shadow.json` for diagnosis. The Scout scheduler logs differences between scheduled configs and Moon's affected config tasks. A separate patch can switch selection to Moon while retaining the existing deployment-mode and duration splits.
