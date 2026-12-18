/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import Fs from 'fs';
import type { Configuration, RspackPluginInstance } from '@rspack/core';
import { NodeLibsBrowserPlugin } from '@kbn/node-libs-browser-webpack-plugin';
import UiSharedDepsNpm from '@kbn/ui-shared-deps-npm';
import { Jsonc, parseKbnImportReq } from '@kbn/repo-packages';
import { DEFAULT_THEME_TAGS } from '@kbn/core-ui-settings-common';
import { rspack } from '../rspack_runtime';
import { discoverPlugins } from '../utils/plugin_discovery';
import { findTargetEntry } from '../utils/entry_generation';
import { getExternals, isKeaReactReduxImport } from './externals';
import {
  getSharedResolveConfig,
  getSharedResolveFallback,
  getSharedModuleRules,
  getSharedModuleParserConfig,
  getSharedIgnoreWarnings,
  getSharedCacheConfig,
  SHARED_PERFORMANCE_CONFIG,
  getMinimizer,
} from './shared_config';
import type { ThemeTag } from '../types';

/**
 * Files that affect the external plugin RSPack build. Used as the single source
 * of truth for both computeConfigHash (version string) and
 * buildDependencies so they stay in sync. Repo-relative paths are resolved
 * against repoRoot; absolute paths (like the DLL manifest) are used as-is.
 */
const CACHE_CONFIG_FILES = [
  'packages/kbn-rspack-optimizer/src/config/create_external_plugin_config.ts',
  'packages/kbn-rspack-optimizer/src/config/shared_config.ts',
  'packages/kbn-rspack-optimizer/src/config/externals.ts',
  'packages/kbn-rspack-optimizer/src/loaders/theme_loader.ts',
  'packages/kbn-rspack-optimizer/src/loaders/require_interop_loader.ts',
  'packages/kbn-swc-config/src/browser.js',
  'packages/kbn-transpiler-config/src/shared_config.ts',
  'package.json',
];

/**
 * The subset of an external plugin's manifest the bundler needs: extra bundle
 * targets to register and the plugins whose public exports it may import.
 */
export interface ExternalPluginManifest {
  /** Absolute path to the manifest file, used in error messages */
  path: string;
  extraPublicDirs?: readonly string[];
  requiredPlugins?: readonly string[];
  requiredBundles?: readonly string[];
}

export interface ExternalPluginConfigOptions {
  /** Path to the Kibana repository root */
  repoRoot: string;
  /** Path to the plugin source directory */
  pluginDir: string;
  /** Plugin ID from the plugin manifest */
  pluginId: string;
  /** Output directory for the built bundle */
  outputDir: string;
  /**
   * Parsed plugin manifest. Defaults to reading `kibana.jsonc` from `pluginDir`;
   * callers that load a legacy `kibana.json` manifest must pass it explicitly.
   */
  manifest?: ExternalPluginManifest;
  /** Build for production (minified) */
  dist?: boolean;
  /** Watch mode */
  watch?: boolean;
  /** Enable caching */
  cache?: boolean;
  /** Theme tags to compile (default: borealislight, borealisdark) */
  themeTags?: ThemeTag[];
  /** Override the shared dependency DLL manifest path. */
  dllManifestPath?: string;
}

/**
 * Create an RSPack configuration for building an EXTERNAL/third-party plugin.
 *
 * This config shares most of its configuration with the main Kibana build
 * (via shared_config.ts) to ensure consistency. The differences are:
 *
 * 1. Single plugin entry instead of unified entry
 * 2. Externalizes cross-plugin imports to __kbnBundles__.get()
 * 3. Output goes to a separate directory
 *
 * The output bundle can be loaded after kibana.bundle.js and will integrate
 * seamlessly with the Kibana plugin system.
 */
export async function createExternalPluginConfig(
  options: ExternalPluginConfigOptions
): Promise<Configuration> {
  const {
    repoRoot,
    pluginDir,
    pluginId,
    outputDir,
    manifest = readPluginManifest(pluginDir),
    dist = false,
    watch = false,
    cache = true,
    themeTags = [...DEFAULT_THEME_TAGS],
    dllManifestPath = UiSharedDepsNpm.dllManifestPath,
  } = options;

  // Discover all in-repo browser plugins to build the cross-plugin externals map.
  // Examples and test plugins are excluded: external plugins should not depend
  // on them.
  const inRepoPlugins = await discoverPlugins({
    repoRoot,
    examples: false,
    testPlugins: false,
    devOnly: false,
  });

  // Build targets map: pkgId -> { pluginId, targets }
  const pluginTargets = new Map<string, { pluginId: string; targets: string[] }>();
  for (const p of inRepoPlugins) {
    pluginTargets.set(p.pkgId, { pluginId: p.id, targets: p.targets });
  }

  const pluginTargetDirs = ['public', ...(manifest.extraPublicDirs ?? [])];

  // Only plugins declared in the manifest may be imported; `core` is always implicit.
  const allowedPluginIds = new Set([
    'core',
    ...(manifest.requiredPlugins ?? []),
    ...(manifest.requiredBundles ?? []),
  ]);

  // Find entry point
  const entryPath = findTargetEntry(pluginDir, 'public');
  if (!entryPath) {
    throw new Error(`No entry point found in ${pluginDir}/public/`);
  }

  // Create wrapper entry that registers with __kbnBundles__
  const wrapperDir = Path.resolve(outputDir, '.rspack-wrappers');
  if (!Fs.existsSync(wrapperDir)) {
    Fs.mkdirSync(wrapperDir, { recursive: true });
  }

  const wrapperPath = createPluginWrapper(wrapperDir, pluginId, pluginDir, pluginTargetDirs);

  // Get shared deps externals (React, EUI, etc.) - same as main build
  const sharedDepsExternals = getExternals();

  // eslint-disable-next-line no-console
  console.log(`[@kbn/rspack-optimizer] Building external plugin: ${pluginId}`);

  return {
    name: `plugin-${pluginId}`,
    mode: dist ? 'production' : 'development',
    // No sourcemaps in dist, cheap-source-map in dev
    devtool: dist ? false : 'cheap-source-map',
    target: ['web', 'es2020'],
    context: pluginDir,

    entry: {
      [pluginId]: wrapperPath,
    },

    output: {
      path: outputDir,
      filename: `${pluginId}.plugin.js`,
      // Short hash names in production, descriptive names in development
      chunkFilename: dist
        ? `${pluginId}.[contenthash:8].js`
        : `${pluginId}.[name].[contenthash:8].js`,
      publicPath: 'auto',
      clean: !watch,
      uniqueName: pluginId,
    },

    // Externalize shared deps AND cross-plugin imports
    externals: [
      // Function externals: skip externalizing react-redux when imported by kea
      // so the NormalModuleReplacementPlugin can redirect it to react-redux-v7.
      ({ context, request }: { context?: string; request?: string }, callback: Function) => {
        if (isKeaReactReduxImport(context, request)) {
          return callback();
        }
        if (request && request in sharedDepsExternals) {
          return callback(null, sharedDepsExternals[request]);
        }
        return callback();
      },
      // Dynamic externals for cross-plugin imports (different from main build).
      // Uses callback-style externals to report errors when an import targets
      // an undeclared directory or an undeclared plugin dependency.
      createCrossPluginExternals(pluginTargets, { allowedPluginIds, manifestPath: manifest.path }),
    ],

    // Use shared resolve config + fallbacks
    resolve: {
      ...getSharedResolveConfig(repoRoot),
      fallback: getSharedResolveFallback(),
    },

    module: {
      // Use shared module rules (same loaders as main build)
      // SWC for performance + require_interop_loader for ESM/CJS interop
      rules: getSharedModuleRules(repoRoot, dist, themeTags, `plugin-${pluginId}`),
      parser: getSharedModuleParserConfig(),
    },

    optimization: {
      moduleIds: dist ? 'deterministic' : 'named',
      chunkIds: dist ? 'deterministic' : 'named',
      splitChunks: {
        chunks: 'async',
      },
      // Production optimizations (same as main build)
      minimize: dist,
      usedExports: dist,
      sideEffects: dist ? true : 'flag',
      concatenateModules: dist,
      minimizer: getMinimizer(dist),
    },

    // Persistent cache for faster rebuilds between restarts.
    // (Rspack v2: moved from experiments.cache to the top-level cache option.)
    cache: getSharedCacheConfig({
      enabled: cache,
      dist,
      repoRoot,
      cacheRoot: pluginDir,
      versionPrefix: 'external-plugin-v4', // bumped for the Rspack 2.x cache format
      configFiles: [...CACHE_CONFIG_FILES, dllManifestPath],
      // The manifest drives extraPublicDirs and the allowed cross-plugin
      // imports, so editing it must invalidate the cache.
      extraBuildDependencies: [Path.resolve(pluginDir, 'package.json'), manifest.path],
    }),

    plugins: [
      // Same plugins as main build
      new NodeLibsBrowserPlugin() as any,

      // Redirect kea's react-redux import to react-redux-v7 so it shares the
      // same React context as the <Provider> from react-redux-v7 used by
      // consumers like enterprise_search.
      new rspack.NormalModuleReplacementPlugin(/^react-redux$/, (resource: any) => {
        if (isKeaReactReduxImport(resource.context, resource.request)) {
          resource.request = 'react-redux-v7';
        }
      }),
      new rspack.DllReferencePlugin({
        context: repoRoot,
        manifest: dllManifestPath,
      }),
      new rspack.DefinePlugin({
        'process.env.NODE_ENV': JSON.stringify(dist ? 'production' : 'development'),
        'process.env.IS_KIBANA_DISTRIBUTABLE': JSON.stringify(dist ? 'true' : 'false'),
      }),
      new rspack.ProgressPlugin({
        prefix: `plugin:${pluginId}`,
      }),
      createWatchManifestPlugin(manifest.path),
    ],

    stats: {
      preset: 'errors-warnings',
      timings: true,
    },

    performance: SHARED_PERFORMANCE_CONFIG,

    // Use shared ignore warnings
    ignoreWarnings: getSharedIgnoreWarnings(),
  };
}

/**
 * Create callback-style externals function for cross-plugin imports.
 *
 * External plugins must use `__kbnBundles__.get()` to access other plugins
 * since they're not bundled together like the main build. This function
 * validates imports against the declared targets of each in-repo plugin and
 * against the importing plugin's own manifest:
 *
 * - If an import targets a directory not declared in `extraPublicDirs`,
 *   the build fails with an explicit error message.
 * - If the imported plugin is not listed in the importing plugin's
 *   `requiredPlugins` or `requiredBundles`, the build fails.
 * - Otherwise the import is externalized to a
 *   `__kbnBundles__.get('plugin/{id}/{target}')` call.
 * - `@kbn/core/public` is handled as a special case and is always allowed.
 *
 * We use callback-style externals (rather than return-style) because
 * rspack's callback API lets us report build errors via `callback(new Error(...))`.
 *
 * The plugin ID comes from the authoritative `pluginId` in the discovered
 * manifest data rather than a kebab-to-camel conversion of the package ID.
 */
export function createCrossPluginExternals(
  pluginTargets: Map<string, { pluginId: string; targets: string[] }>,
  deps: { allowedPluginIds: ReadonlySet<string>; manifestPath: string }
) {
  return ({ request }: { request?: string }, callback: (err?: Error, result?: string) => void) => {
    if (!request) return callback();

    // .json and ?raw imports are not cross-plugin externals
    if (request.endsWith('.json') || request.endsWith('?raw')) {
      return callback();
    }

    const parsed = parseKbnImportReq(request);
    if (!parsed) return callback();

    // @kbn/core is not in the pluginTargets map — handle it specially
    if (parsed.pkgId === '@kbn/core') {
      if (parsed.target === 'public' || parsed.target.startsWith('public/')) {
        return callback(undefined, `__kbnBundles__.get('entry/core/public')`);
      }
      return callback();
    }

    const remote = pluginTargets.get(parsed.pkgId);
    if (!remote) return callback();

    if (!remote.targets.includes(parsed.target)) {
      return callback(
        new Error(
          `import [${request}] references a non-public export of the [${remote.pluginId}] ` +
            `bundle and must point to one of the public directories: [${remote.targets}]`
        )
      );
    }

    if (!deps.allowedPluginIds.has(remote.pluginId)) {
      return callback(
        new Error(
          `import [${request}] references a public export of the [${remote.pluginId}] bundle, ` +
            `but that bundle is not in the "requiredPlugins" or "requiredBundles" list in the ` +
            `plugin manifest [${deps.manifestPath}]`
        )
      );
    }

    const bundleId = `plugin/${remote.pluginId}/${parsed.target}`;
    return callback(undefined, `__kbnBundles__.get('${bundleId}')`);
  };
}

/**
 * Register the plugin manifest as a watched file dependency so callers running
 * `compiler.watch()` are notified when it changes. The allowed cross-plugin
 * imports are captured once per config and rspack's incremental make does not
 * re-factorize a previously failed import, so the caller must restart the
 * compiler on manifest changes (see the kbn-plugin-helpers `optimize` task).
 */
export function createWatchManifestPlugin(manifestPath: string): RspackPluginInstance {
  return {
    apply(compiler) {
      compiler.hooks.thisCompilation.tap('ExternalPluginManifest', (compilation) => {
        compilation.fileDependencies.add(manifestPath);
      });
    },
  };
}

/**
 * Read the plugin's `kibana.jsonc` manifest. Returns an empty manifest (no
 * extra targets, no declared dependencies) if it doesn't exist; a malformed
 * manifest is a hard error rather than silently dropping declarations.
 */
export function readPluginManifest(pluginDir: string): ExternalPluginManifest {
  const path = Path.join(pluginDir, 'kibana.jsonc');
  if (!Fs.existsSync(path)) {
    return { path };
  }
  const parsed = Jsonc.parse(Fs.readFileSync(path, 'utf-8')) as {
    plugin?: Omit<ExternalPluginManifest, 'path'>;
  };
  return { path, ...parsed.plugin };
}

/**
 * Create a wrapper entry module that:
 * 1. Imports each target entry of the plugin
 * 2. Registers all targets with `__kbnBundles__`
 *
 * Every target in `['public', ...extraPublicDirs]` is registered with
 * `__kbnBundles__.define()`. This ensures external plugins' extra targets
 * are also available at runtime via `__kbnBundles__.get('plugin/{id}/{target}')`.
 *
 * @param targets - The plugin's resolved targets (['public', ...extraPublicDirs])
 */
export function createPluginWrapper(
  wrapperDir: string,
  pluginId: string,
  pluginDir: string,
  targets: string[]
): string {
  const wrapperPath = Path.join(wrapperDir, `${pluginId}-wrapper.js`);

  // Resolve each target to an import + registration block.
  // Only include targets that have an index file (validated at build time).
  const targetEntries: Array<{ target: string; entryPath: string; varName: string }> = [];
  for (const target of targets) {
    const entryPath = findTargetEntry(pluginDir, target);
    if (entryPath) {
      const varName = `plugin_${target.replace(/[^a-zA-Z0-9]/g, '_')}`;
      targetEntries.push({ target, entryPath, varName });
    }
  }

  if (targetEntries.length === 0) {
    throw new Error(`No entry points found for plugin ${pluginId} in targets: [${targets}]`);
  }

  // IMPORTANT: We use `import * as varName` (full namespace import) and pass
  // `() => varName` to __kbnBundles__.define(). The full namespace reference
  // is necessary because __kbnBundles__ is a global outside the bundle graph,
  // and external plugins consume these exports at runtime via
  // __kbnBundles__.get(). Destructuring would allow the bundler to drop
  // exports that appear unused in this compilation scope.
  const imports = targetEntries
    .map((t) => `import * as ${t.varName} from ${JSON.stringify(t.entryPath)};`)
    .join('\n');

  const registrations = targetEntries
    .map(
      (t) =>
        `__kbnBundles__.define('plugin/${pluginId}/${t.target}', () => ${t.varName}, 'plugin/${pluginId}/${t.target}');`
    )
    .join('\n');

  // Use the first target (public) for the default re-export
  const primaryEntry = targetEntries[0];

  const content = `// Auto-generated wrapper for external plugin: ${pluginId}
// Targets registered: [${targets.join(', ')}]
// All targets validated at build time via findTargetEntry

${imports}

if (typeof __kbnBundles__ === 'undefined') {
  throw new Error(
    'External plugin "${pluginId}" loaded before Kibana bundles. ' +
    'Make sure to load this plugin after kibana.bundle.js'
  );
}

${registrations}

export * from ${JSON.stringify(primaryEntry.entryPath)};
export default ${primaryEntry.varName};
`;

  Fs.writeFileSync(wrapperPath, content);
  return wrapperPath;
}
