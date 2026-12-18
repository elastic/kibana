/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Chunk, ChunkGroup, Module, OptimizationSplitChunksOptions } from '@rspack/core';
import type { PluginEntry } from '../types';

type CacheGroups = NonNullable<OptimizationSplitChunksOptions['cacheGroups']>;
type CacheGroup = Exclude<CacheGroups[string], false | string | RegExp | Function | undefined>;
type CacheGroupTestCtx = Parameters<Extract<NonNullable<CacheGroup['test']>, Function>>[1];

/** Name prefix of the shared chunks that hold the code anonymous-page plugins use. */
export const ANONYMOUS_CHUNK_PREFIX = 'anon-';

/** Priority offset that puts every anonymous cache group above every regular one. */
const ANONYMOUS_PRIORITY_OFFSET = 100;

/**
 * Returns the plugin IDs that load on anonymous pages: the plugins with
 * `enabledOnAnonymousPages`, their `requiredPlugins` and `requiredBundles` graph, and
 * core. Same rule as `filterUiPlugins` and `getPluginsBundlePaths` in core rendering.
 */
export const getAnonymousPluginIds = (plugins: readonly PluginEntry[]): Set<string> => {
  const byId = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const toProcess = plugins.filter((p) => p.enabledOnAnonymousPages).map((p) => p.id);
  const result = new Set<string>(['core']);
  while (toProcess.length > 0) {
    const id = toProcess.pop() as string;
    const plugin = byId.get(id);
    if (!plugin || result.has(id)) continue;
    result.add(id);
    const dependencies = [...plugin.requiredPlugins, ...plugin.requiredBundles];
    toProcess.push(...dependencies.filter((dependencyId) => !result.has(dependencyId)));
  }
  return result;
};

const PLUGIN_CHUNK_PREFIX = 'plugin-';

/**
 * Returns true when the chunk belongs to an anonymous plugin: the chunk group or one of
 * its ancestors is the `plugin-<id>` group of an anonymous plugin. Lazy chunks count, so
 * an `import()` inside an anonymous plugin never pulls in the regular shared chunks.
 */
const createAnonymousChunkMatcher = (anonymousPluginIds: ReadonlySet<string>) => {
  const memo = new Map<string, boolean>();

  const groupIsAnonymous = (group: ChunkGroup, visiting: Set<ChunkGroup>): boolean => {
    const { name } = group;
    if (name?.startsWith(PLUGIN_CHUNK_PREFIX)) {
      return anonymousPluginIds.has(name.slice(PLUGIN_CHUNK_PREFIX.length));
    }
    if (name && memo.has(name)) return memo.get(name) as boolean;
    if (visiting.has(group)) return false;
    visiting.add(group);
    const result = group.getParents().some((parent) => groupIsAnonymous(parent, visiting));
    if (name) memo.set(name, result);
    return result;
  };

  return (chunk: Chunk): boolean => {
    for (const group of chunk.groupsIterable) {
      if (groupIsAnonymous(group, new Set())) return true;
    }
    return false;
  };
};

const matchesBaseTest = (
  test: CacheGroup['test'],
  module: Module,
  ctx: CacheGroupTestCtx
): boolean => {
  if (test === undefined) return true;
  if (typeof test === 'function') return test(module, ctx);
  const name = module.nameForCondition() ?? '';
  return typeof test === 'string' ? name.startsWith(test) : test.test(name);
};

/**
 * For every named (preloaded) cache group, adds an `anon-` copy that takes the modules
 * anonymous plugins use. Anonymous pages then load only the small `anon-*` chunks, and
 * authenticated pages load both sets.
 */
const withAnonymousCacheGroups = (
  cacheGroups: CacheGroups,
  anonymousPluginIds: ReadonlySet<string>
): CacheGroups => {
  const isAnonymousChunk = createAnonymousChunkMatcher(anonymousPluginIds);
  const anonymousGroups: CacheGroups = {};
  for (const [key, group] of Object.entries(cacheGroups)) {
    if (!group || typeof group !== 'object' || typeof group.name !== 'string') continue;
    const { test, name, priority = 0 } = group;
    anonymousGroups[`${key}Anonymous`] = {
      ...group,
      name: `${ANONYMOUS_CHUNK_PREFIX}${name}`,
      priority: priority + ANONYMOUS_PRIORITY_OFFSET,
      test: (module: Module, ctx: CacheGroupTestCtx) =>
        matchesBaseTest(test, module, ctx) &&
        ctx.chunkGraph.getModuleChunks(module).some(isAnonymousChunk),
    };
  }
  return { ...cacheGroups, ...anonymousGroups };
};

/**
 * jQuery and the Flot plugin package are only used by Canvas, Stack Monitoring,
 * and vislib. Those apps already load this code from nested `import()`s. If they
 * land in a *named* cache group (`vendors`, `shared-packages`, `shared-misc`)
 * ChunkPreloadManifestPlugin puts that chunk on every Kibana bootstrap.
 *
 * `name: false` marks the chunk on demand. ChunkPreloadManifestPlugin skips
 * those groups when building the bootstrap `load()` list, so the chunk is
 * fetched only when those apps load. Keep this regex in sync with the
 * exclusions on `vendors`, `sharedPackages`, and `default`.
 */
export const JQUERY_FLOT_MODULE =
  /[\\/]node_modules[\\/]jquery(?:[\\/]|$)|[\\/]packages[\\/]shared[\\/]kbn-flot-charts[\\/]/;

const isJqueryFlotModule = (name: string | null | undefined): boolean =>
  typeof name === 'string' && JQUERY_FLOT_MODULE.test(name);

/**
 * Return the splitChunks cache groups used by the unified single-compilation
 * build.  Extracted here so that both the build config and the limits
 * validation code can derive the set of named shared chunk names from the
 * same source of truth.
 *
 * CACHE GROUP PRIORITY ORDER (highest wins):
 *   50: jqueryFlot       - jquery + kbn-flot-charts (unnamed, not preloaded)
 *   45: vendorsHeavy     - specific heavy node_modules
 *   40: vendors          - /node_modules/ (minChunks: 3)
 *   35: sharedPlugins    - /plugins/  (all cross-plugin shared code)
 *   32: corePackages     - /src/core/packages/
 *   31: sharedPackages   - /packages/(shared|private)/  (platform packages)
 *   30: solutionPackages - /solutions/* /packages/
 *   29: rootPackages     - /packages/kbn-/  (repo root + x-pack/packages)
 *  -20: default          - catch-all (minChunks: 3, name: 'shared-misc')
 *
 * Named groups use category-level static names so they can be preloaded and
 * tracked as page-load metrics. `jqueryFlot` uses `name: false` so
 * ChunkPreloadManifestPlugin omits it from bootstrap. No maxSize — benchmarked at
 * 500K/1M/6M/10M/20M (global and per-group); all caused regressions.
 */
export const getSplitChunksCacheGroups = (anonymousPluginIds?: ReadonlySet<string>): CacheGroups =>
  anonymousPluginIds
    ? withAnonymousCacheGroups(getBaseCacheGroups(), anonymousPluginIds)
    : getBaseCacheGroups();

const getBaseCacheGroups = (): CacheGroups => ({
  // Disable rspack's built-in defaultVendors group (test: /node_modules/i,
  // priority: -10). Without this, node_modules shared by fewer than 3
  // chunks bypass our custom `vendors` group (minChunks: 3) and create
  // unnecessary small vendor chunks via the hidden default.
  defaultVendors: false,

  // Canvas / Monitoring / vislib share jquery + Flot. Must win over `vendors`
  // and `sharedPackages`. `name: false` marks it on demand so the preload
  // manifest leaves it out of bootstrap.
  jqueryFlot: {
    test: JQUERY_FLOT_MODULE,
    name: false,
    chunks: 'async' as const,
    priority: 50,
    minChunks: 2,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // --- Vendor cache groups (highest priority among named groups) ---
  // Named vendor groups beat /plugins/ and /packages/ path matches so
  // node_modules never leak into those chunks. jquery is excluded here
  // and handled by `jqueryFlot` above.
  vendorsHeavy: {
    test: /[\\/]node_modules[\\/](maplibre-gl|@xyflow|ace-builds|vega|pdf-lib|d3-|dagre|graphlib|ajv|handlebars)/,
    name: 'vendors-heavy',
    chunks: 'async' as const,
    priority: 45,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // Shared vendors -- all node_modules shared by 3+ chunks,
  // consolidated into a single 'vendors' chunk.
  vendors: {
    test: /[\\/]node_modules[\\/](?!jquery(?:[\\/]|$))/,
    name: 'vendors',
    priority: 40,
    minChunks: 3,
    reuseExistingChunk: true,
  },

  // --- Plugin cache group ---
  // All cross-plugin shared modules merged into a single 'shared-plugins'
  // chunk.  Covers all plugin directories:
  //   - src/platform/plugins/(shared|private)/<name>/
  //   - x-pack/platform/plugins/(shared|private)/<name>/
  //   - x-pack/solutions/<solution>/plugins/<name>/
  sharedPlugins: {
    test: /[\\/]plugins[\\/]/,
    name: 'shared-plugins',
    chunks: 'async' as const,
    priority: 35,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // --- Core packages cache group ---
  // src/core/packages/ (~122 browser-relevant packages).
  // All core modules merge into a single 'shared-core' chunk to minimise
  // HTTP requests under HTTP/1.1.  Kibana deploys as a whole, so
  // per-subdomain cache isolation adds no value.
  corePackages: {
    test: /[\\/]src[\\/]core[\\/]packages[\\/]/,
    name: 'shared-core',
    chunks: 'async' as const,
    priority: 32,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // --- Platform packages cache group ---
  // packages/(shared|private)/ — the most impactful shared packages
  // (kbn-palettes, shared-ux, kbn-field-types, etc.).
  // Merged into a single 'shared-packages' chunk.
  sharedPackages: {
    test: /[\\/]packages[\\/](?:shared|private)[\\/](?!kbn-flot-charts[\\/])/,
    name: 'shared-packages',
    chunks: 'async' as const,
    priority: 31,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // --- Solution packages cache group ---
  // x-pack/solutions/<solution>/packages/ (~47 browser-relevant).
  // Merged into a single 'shared-solution-packages' chunk.
  solutionPackages: {
    test: /[\\/]solutions[\\/][^\\/]+[\\/]packages[\\/]/,
    name: 'shared-solution-packages',
    chunks: 'async' as const,
    priority: 30,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // --- Root packages cache group ---
  // packages/kbn-*/ at repo root + x-pack/packages/kbn-*/.
  // Currently all ~60 are tooling/server-only so this produces no
  // chunks, but kept as a safety net for future browser-side packages.
  rootPackages: {
    test: /[\\/]packages[\\/]kbn-/,
    name: 'shared-root-packages',
    chunks: 'async' as const,
    priority: 29,
    minChunks: 3,
    minSize: 0,
    reuseExistingChunk: true,
  },

  // Catch-all for shared async code not matched by named groups above.
  // Static name merges all remaining modules into a single chunk.
  default: {
    test: (module) => !isJqueryFlotModule(module.identifier()),
    minChunks: 3,
    priority: -20,
    reuseExistingChunk: true,
    name: 'shared-misc',
  },
});

/**
 * Derive the set of named shared chunk names from the cache groups config.
 * Used by BundleMetricsPlugin (to identify shared chunks vs the `kibana`
 * entry chunk) and by validateLimitsForAllBundles (to tolerate shared chunk
 * entries in limits.yml).
 */
export const getSharedChunkNames = (): Set<string> => {
  const names = new Set<string>();
  for (const group of Object.values(getSplitChunksCacheGroups(new Set()))) {
    if (group && typeof group === 'object' && typeof group.name === 'string') {
      names.add(group.name);
    }
  }
  return names;
};
