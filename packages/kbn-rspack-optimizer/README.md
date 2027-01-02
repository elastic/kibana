# @kbn/rspack-optimizer

The Kibana optimizer: an Rspack-based bundler for Kibana platform plugins. Builds core and all plugins in a single unified compilation using Rspack's Rust-based engine.

## Architecture

The optimizer uses a **unified single-compilation** model:

```
┌──────────────────────────────────────────────────────────────────┐
│                    UNIFIED COMPILATION                            │
├──────────────────────────────────────────────────────────────────┤
│                                                                   │
│  Generated Entry (kibana-unified-entry.js)                       │
│  ┌─────────────────────────────────────────────────────────────┐ │
│  │  Phase 1 (sync):  Core                                      │ │
│  │  Phase 2 (async): All plugins via import()                  │ │
│  └─────────────────────────────────────────────────────────────┘ │
│                         │                                         │
│                    RSPack builds                                  │
│                         │                                         │
│  ┌─────────────────────────────────────────────────────────────┐ │
│  │  target/public/bundles/                                      │ │
│  │  ├── kibana.bundle.js        (main entry + runtime)         │ │
│  │  └── chunks/                                                 │ │
│  │      ├── vendors-heavy.abc123.js   (maplibre, ace, etc.)    │ │
│  │      ├── 1a2b3c4d.js              (async plugin chunks)     │ │
│  │      └── ...                                                 │ │
│  └─────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Externals (NOT bundled - served separately by webpack):         │
│  ┌─────────────────────────────────────────────────────────────┐ │
│  │  @kbn/ui-shared-deps-npm  (react, @elastic/eui, lodash...) │ │
│  │  @kbn/ui-shared-deps-src  (@kbn/i18n, @emotion/react...)   │ │
│  └─────────────────────────────────────────────────────────────┘ │
│                                                                   │
└──────────────────────────────────────────────────────────────────┘
```

### How it works

1. **Plugin discovery** scans known plugin directories and collects all plugins with a `public/index.{ts,tsx}` entry.

2. **Entry generation** creates `target/.rspack-entry-wrappers/kibana-unified-entry.js` which synchronously imports core and asynchronously imports all plugins via `import()`.

3. **One Rspack MultiCompiler** builds the npm DLL, Monaco workers, source shared dependencies, the Vega sandbox iframe bundle, and Kibana in dependency order. Shared dependencies remain externalized and are served as `<script>` tags before `kibana.bundle.js`.

4. **Chunk splitting** is handled automatically by RSPack's `splitChunks` configuration. Heavy vendor libraries (maplibre-gl, ace-builds, vega, etc.) are split into separate async chunks. Common code used by 3+ plugins is also extracted.

5. **Cache busting** is handled by Kibana's `shaDigest` path-based mechanism for all static assets, so output filenames do not need content hashes (except async chunks, which use `[contenthash:8]`).

### Externals

Shared dependencies are NOT bundled into `kibana.bundle.js`. They are externalized to `__kbnSharedDeps__` and `__kbnSharedDeps_npm__` globals, which are loaded from separately-built bundles. This avoids duplicating React, EUI, and other large libraries. The full list is in `src/config/externals.ts`.

## Usage

### Emotion SWC plugin compatibility

For each `@rspack` Renovate group PR and any other change to `@rspack/core` or
`@swc/plugin-emotion`, check the proposed pair before approving. The plugin runs
against the Rust `swc_core` bundled in Rspack. The repository's `@swc/core` npm
dependency is independent of this check.

1. Find `swc_core` in `Cargo.lock` at the proposed Rspack release tag. Select
   that Rspack version in the [SWC plugin registry](https://plugins.swc.rs/) and
   compare the proposed Emotion plugin release with its compatibility range.
   If the registry lacks either release, find the plugin's source commit in
   the npm version's provenance and look up `swc_core` in that commit's
   `Cargo.lock`. Use the versions to select a candidate and confirm it with
   the runtime check below. See [Rspack's SWC version guidance](https://rspack.rs/errors/swc-plugin-version).
2. Check out the proposed versions and run this from the Kibana repository root
   with the Node version in `.nvmrc`. This installs the two exact pins and their
   dependencies in a temporary directory and needs no Kibana bootstrap.

   ```sh
   (
     set -eu
     deps_dir=$(mktemp -d)
     trap 'rm -rf "$deps_dir"' EXIT
     rspack_version=$(node -p 'require("./package.json").devDependencies["@rspack/core"]')
     emotion_version=$(node -p 'require("./package.json").devDependencies["@swc/plugin-emotion"]')
     npm install --prefix "$deps_dir" --ignore-scripts --no-audit --no-fund \
       "@rspack/core@$rspack_version" "@swc/plugin-emotion@$emotion_version"
     node packages/kbn-rspack-optimizer/scripts/check_emotion_swc.mts "$deps_dir"
   )
   ```

   The check must exit successfully and report that the Emotion selector
   targets were generated. If compilation fails, panics, or omits the targets,
   resolve the mismatch and rerun the check before approving the update.

### CLI

```bash
# Full production build (minified, no source maps)
node scripts/build_kibana_platform_plugins.js --dist

# Development with watch mode
node scripts/build_kibana_platform_plugins.js --watch

# Dev mode starts the optimizer in watch mode automatically
pnpm start
```

### CLI Options

```
Build Options:
  --watch, -w               Enable watch mode for development
  --dist                    Build for distribution (minified, no source maps)
  --examples                Include example plugins
  --test-plugins            Include test plugins
  --no-dev-only             Exclude devOnly plugins (included by default, even with --dist;
                            node scripts/build always excludes them)
  --themes <tags>           Comma-separated theme tags to build (default: all)
  --output-root <dir>       Output root directory (default: repo root)
  --no-cache                Disable filesystem caching
  --no-hmr                  Disable Hot Module Replacement in watch mode

Debugging:
  --no-inspect-workers      Don't forward --inspect to worker processes (default: forward)

Bundle Limits:
  --update-limits           Build in dist mode and update limits.yml (always full build)
  --validate-limits         Validate limits.yml against discovered plugins (no build)
  --limits <path>           Override limits.yml path (default: packages/kbn-rspack-optimizer/limits.yml)

limits.yml contains entries for both plugins and named shared chunks (shared-core,
shared-plugins, shared-packages, vendors, vendors-heavy, shared-misc, etc.).
Shared chunk entries are managed by --update-limits and tolerated by --validate-limits.
The set of tracked shared chunks is derived from getSplitChunksCacheGroups() in
src/config/split_chunks.ts -- no static list to maintain.

Profile Mode (one-time build with bundle analysis):
  --profile                 Full profiling with stats.json + RsDoctor report
  --profile-stats-only      Fast profiling with stats.json only (skips RsDoctor)
  --profile-focus <ids>     Comma-separated plugin IDs for focused stats.json with module detail
                            Note: --watch is ignored in profile mode
```

#### `--profile-focus` (focused profiling)

When profiling, the full stats for 200+ plugins can exceed memory limits if module-level detail is enabled. The `--profile-focus` flag runs a **full build** (all plugins are compiled, output is complete and working) but generates a **focused `stats.json`** scoped to specific plugins with full module-level detail:

```bash
# Profile only the dashboard plugin and its chunks
node scripts/build_kibana_platform_plugins.js --profile --profile-focus=dashboard

# Profile multiple plugins
node scripts/build_kibana_platform_plugins.js --profile-stats-only --profile-focus=dashboard,data,discover
```

Chunks are included if their name exactly matches `plugin-<id>`, or if they are shared chunks containing modules from the focused plugin's source directory. The focused stats include:
- Chunks belonging to the specified plugins (exact name match)
- Shared chunks containing modules originating from a focused plugin's directory
- All modules within matched chunks (deduplicated)
- Assets referenced by those chunks

Without `--profile-focus`, stats are generated with minimal detail (no module info) to avoid the JS string length limit.

#### `--inspect-workers`

By default, when the parent Node.js process is started with `--inspect` or `--inspect-brk`, the optimizer forwards the inspect flag to worker processes with an auto-incremented port. Use `--no-inspect-workers` to disable this:

```bash
# Workers will be inspectable at port 9230, 9231, etc.
node --inspect scripts/build_kibana_platform_plugins.js

# Disable worker inspection
node --inspect scripts/build_kibana_platform_plugins.js --no-inspect-workers
```

### Profiling

Generate bundle analysis data to identify optimization opportunities:

```bash
# Full profiling: stats.json + RsDoctor interactive report
node scripts/build_kibana_platform_plugins.js --profile

# Quick profiling: stats.json only (faster, no RsDoctor)
node scripts/build_kibana_platform_plugins.js --profile-stats-only

# Profile a production build
node scripts/build_kibana_platform_plugins.js --dist --profile
```

After profiling, analyze the output:

- **stats.json**: Upload to [Statoscope](https://statoscope.tech/) or use `webpack-bundle-analyzer`
- **RsDoctor**: Opens an interactive report with build timing, module graph, and duplicate detection

Profiling runs in an isolated worker process with extra memory (8 GB) to handle the large stats output.

## Persistent Caching

The optimizer uses RSPack's persistent filesystem cache for fast rebuilds between restarts:

- **Cache location**: `node_modules/.cache/.rspack-cache/{dev|dist}/`
- **Separate caches**: Dev and dist builds use isolated cache directories to prevent stale cache issues
- **Invalidation**: Cache version includes a hash of all config files (`externals.ts`, `shared_config.ts`, etc.) so config changes automatically invalidate the cache
- **Disable**: Use `--no-cache` to skip caching entirely
- **Clear all**: `rm -rf node_modules/.cache/.rspack-cache`

## Watch Mode

In watch mode (`--watch`), the initial build shows full progress details. Subsequent rebuilds produce a single summary line:

```
succ  Rebuilt 211 entries in 2.3s (68.2 MB)
```

The `PluginWatchPlugin` monitors `kibana.jsonc` files and automatically regenerates the entry when plugins are added or removed.

## Production Optimizations

When building with `--dist`:

- **Minification**: SWC-based JS minification targeting ES2020 (safe per `.browserslistrc`)
- **Tree shaking**: `usedExports` + `sideEffects` for dead code elimination
- **Scope hoisting**: `concatenateModules` for smaller output
- **Deterministic IDs**: Stable module/chunk IDs for consistent caching
- **No source maps**: Omitted in production for smaller bundles

## External Plugin Builds

Third-party plugins are built using `kbn-plugin-helpers`, which uses a separate RSPack configuration (`createExternalPluginConfig`) that is independent of the unified internal build:

```bash
# Build an external plugin
node /path/to/kibana/scripts/plugin_helpers build

# Or programmatically
import { createExternalPluginConfig } from '@kbn/rspack-optimizer';
```

External plugins do **not** use the unified `build_kibana_platform_plugins.js` script — they have their own standalone compilation config that links against Kibana's shared dependencies (DLL bundles).

## Programmatic API

```typescript
import { runBuild } from '@kbn/rspack-optimizer';

const result = await runBuild({
  repoRoot: '/path/to/kibana',
  dist: true,
  watch: false,
});

if (result.success) {
  console.log('Build completed');
} else {
  console.error('Build failed:', result.errors);
}
```

### Key exports

| Export | Description |
|--------|-------------|
| `runBuild` | Run the unified RSPack build |
| `BuildOptions` | Options for `runBuild` |
| `BuildResult` | Result from `runBuild` (success, errors, close fn) |
| `runRspackCli` | CLI entry point |
| `RspackOptimizer` | Dev-mode optimizer class (used by `kbn-cli-dev-mode`) |
| `createSingleCompileConfig` | Generate RSPack config for unified build |
| `createExternalPluginConfig` | Generate RSPack config for external plugins |
| `getExternals` | Shared dependency externals mapping |
| `discoverPlugins` | Scan directories for Kibana plugins |
| `readLimits` | Read and parse limits.yml |
| `validateLimitsForAllBundles` | Validate limits.yml structure against discovered plugins |
| `updateBundleLimits` | Update limits.yml with current bundle sizes |
| `DEFAULT_LIMITS_PATH` | Default path to limits.yml |
| `getSplitChunksCacheGroups` | Cache groups config for splitChunks (single source of truth) |
| `getSharedChunkNames` | Set of named shared chunk names derived from cache groups |

## Environment Variables

| Variable | Description |
|----------|-------------|
| `KBN_HMR=false` | Disable HMR (alternative to `--no-hmr`) |
| `KBN_HMR_PORT=5678` | Override the HMR SSE server port (default: 5678) |
| `KBN_HMR_HOST=0.0.0.0` | Bind address of the HMR SSE server (default: `127.0.0.1`). Set it when the browser reaches Kibana over a LAN, VPN, VM or container address; the client connects to the HMR port on the same hostname it loaded Kibana from. |
