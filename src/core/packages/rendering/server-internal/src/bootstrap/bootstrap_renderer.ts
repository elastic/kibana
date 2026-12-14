/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Path from 'path';
import { createHash } from 'crypto';
import type { BehaviorSubject } from 'rxjs';
import type { PackageInfo } from '@kbn/config';
import { fromRoot } from '@kbn/repo-info';
import type { KibanaRequest, HttpAuth } from '@kbn/core-http-server';
import {
  type DarkModeValue,
  type ThemeName,
  parseDarkModeValue,
} from '@kbn/core-ui-settings-common';
import type { IUiSettingsClient } from '@kbn/core-ui-settings-server';
import type { UiPlugins } from '@kbn/core-plugins-base-server-internal';
import type { InternalUserSettingsServiceSetup } from '@kbn/core-user-settings-server-internal';
import type { InjectedMetadataCdn } from '@kbn/core-injected-metadata-common-internal';
import { getPluginsBundlePaths } from './get_plugin_bundle_paths';
import { getRspackDependencyPaths } from './get_js_dependency_paths';
import { renderTemplate } from './render_template';
import { getBundlesHref } from '../render_utils';

export type BootstrapRendererFactory = (factoryOptions: FactoryOptions) => BootstrapRenderer;
export type BootstrapRenderer = (options: RenderedOptions) => Promise<RendererResult>;

interface FactoryOptions {
  /** Can be a URL, in the case of a CDN, or a base path if serving from Kibana */
  baseHref: string;
  /** Returns the CDN state of the request, `undefined` when no CDN is configured. */
  getCdnState?: (request: KibanaRequest) => InjectedMetadataCdn | undefined;
  packageInfo: PackageInfo;
  uiPlugins: UiPlugins;
  auth: HttpAuth;
  userSettingsService?: InternalUserSettingsServiceSetup;
  themeName$: BehaviorSubject<ThemeName>;
}

interface RenderedOptions {
  request: KibanaRequest;
  uiSettingsClient: IUiSettingsClient;
  isAnonymousPage?: boolean;
}

interface RendererResult {
  body: string;
  etag: string;
}

interface ChunkPreloadManifest {
  allChunks?: string[];
  entrypointChunks?: Record<string, string[]>;
}

/** Converts parsed JSON into a chunk manifest that is safe to consume. */
export const normalizeChunkPreloadManifest = (value: unknown): ChunkPreloadManifest => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { allChunks: [] };
  }

  const { allChunks, entrypointChunks } = value as Record<string, unknown>;
  return {
    allChunks: Array.isArray(allChunks)
      ? allChunks.filter((chunk): chunk is string => typeof chunk === 'string')
      : [],
    ...(entrypointChunks !== null &&
    typeof entrypointChunks === 'object' &&
    !Array.isArray(entrypointChunks)
      ? { entrypointChunks: entrypointChunks as Record<string, string[]> }
      : {}),
  };
};

/** Returns the preload chunks required by the selected internal plugin entries. */
export const getChunkFilenamesForPlugins = (
  manifest: ChunkPreloadManifest,
  pluginIds: string[]
): string[] => {
  const { allChunks = [], entrypointChunks } = manifest;
  if (
    !entrypointChunks ||
    pluginIds.some((pluginId) => !Array.isArray(entrypointChunks[pluginId]))
  ) {
    return allChunks;
  }

  return [...new Set(pluginIds.flatMap((pluginId) => entrypointChunks[pluginId]))].sort();
};

export const bootstrapRendererFactory: BootstrapRendererFactory = ({
  packageInfo,
  baseHref,
  getCdnState,
  uiPlugins,
  auth,
  userSettingsService,
  themeName$,
}) => {
  const isAuthenticated = (request: KibanaRequest) => {
    const { status: authStatus } = auth.get(request);
    // status is 'unknown' when auth is disabled. we just need to not be `unauthenticated` here.
    return authStatus !== 'unauthenticated';
  };

  const useHMR = !packageInfo.dist && process.env.KBN_HMR !== 'false';
  const isDist = packageInfo.dist;

  // Read chunk-manifest.json to get async chunk filenames for the load() array.
  // Cached in dist mode (chunks don't change at runtime). In dev mode, re-read each
  // request so HMR-triggered recompilations are picked up.
  let cachedChunkManifest: ChunkPreloadManifest | null = null;
  const getChunkManifest = (): ChunkPreloadManifest => {
    if (isDist && cachedChunkManifest) {
      return cachedChunkManifest;
    }
    try {
      const manifestPath = fromRoot('target/public/bundles/chunk-manifest.json');
      const raw = Fs.readFileSync(manifestPath, 'utf-8');
      const manifest = normalizeChunkPreloadManifest(JSON.parse(raw));
      if (isDist) {
        cachedChunkManifest = manifest;
      }
      return manifest;
    } catch {
      return {};
    }
  };

  // Detect external plugins once at startup (not per-request).
  // External plugins live in the plugins/ directory and have standalone bundles
  // built by kbn-plugin-helpers. Only check that directory — internal plugins are
  // compiled into kibana.bundle.js and their directories may contain leftover
  // bundles that must not be loaded separately.
  const externalPluginIds = new Set<string>();
  const externalPluginsDir = fromRoot('plugins') + Path.sep;
  for (const [pluginId, { publicTargetDir }] of uiPlugins.internal.entries()) {
    if (!publicTargetDir.startsWith(externalPluginsDir)) {
      continue;
    }
    const standaloneBundle = Path.join(publicTargetDir, `${pluginId}.plugin.js`);
    if (Fs.existsSync(standaloneBundle)) {
      externalPluginIds.add(pluginId);
    }
  }

  return async function bootstrapRenderer({ uiSettingsClient, request, isAnonymousPage = false }) {
    let darkMode: DarkModeValue = false;
    const themeName = themeName$.getValue();

    try {
      const authenticated = isAuthenticated(request);

      if (authenticated) {
        const userSettingDarkMode = await userSettingsService?.getUserSettingDarkMode(request);

        if (userSettingDarkMode !== undefined) {
          darkMode = userSettingDarkMode;
        } else {
          darkMode = parseDarkModeValue(await uiSettingsClient.get('theme:darkMode'));
        }
      }
    } catch (e) {
      // just use the default values in case of connectivity issues with ES
    }

    const colorMode = darkMode === false ? 'light' : darkMode === true ? 'dark' : 'system';
    const themeTagName = themeName;
    const cdn = getCdnState?.(request);
    const bundlesHref = getBundlesHref(cdn?.fallbackActive ? cdn.fallbackHrefBase : baseHref);

    const bundlePaths = getPluginsBundlePaths({
      uiPlugins,
      bundlesHref,
      isAnonymousPage,
    });

    // Only load external plugins this page needs (enabled, anonymous-page filtered, or
    // required bundles), keeping the startup detection order for their script tags.
    const externalPluginInfos = [...externalPluginIds].flatMap((pluginId) => {
      const info = bundlePaths.get(pluginId);
      return info ? [{ pluginId, ...info }] : [];
    });
    const externalPluginScriptPaths = externalPluginInfos.map(({ bundlePath }) => bundlePath);

    const internalPluginIds = [
      'core',
      ...[...bundlePaths.keys()].filter((pluginId) => !externalPluginIds.has(pluginId)),
    ];
    const chunkPaths = getChunkFilenamesForPlugins(getChunkManifest(), internalPluginIds).map(
      (filename) => `${bundlesHref}/${filename}`
    );

    const jsDependencyPaths = getRspackDependencyPaths(
      bundlesHref,
      externalPluginScriptPaths,
      chunkPaths
    );

    const bundlesDir = `${bundlesHref}/`;
    const publicPathMap = JSON.stringify({
      core: bundlesDir,
      'kbn-ui-shared-deps-src': `${bundlesHref}/kbn-ui-shared-deps-src/`,
      'kbn-ui-shared-deps-npm': `${bundlesHref}/kbn-ui-shared-deps-npm/`,
      'kbn-monaco': `${bundlesHref}/kbn-monaco/`,
      // Internal plugins use the unified bundles directory
      ...Object.fromEntries(
        [...bundlePaths.keys()]
          .filter((pluginId) => !externalPluginIds.has(pluginId))
          .map((pluginId) => [pluginId, bundlesDir])
      ),
      // External plugins use their own versioned bundle route
      ...Object.fromEntries(
        externalPluginInfos.map(({ pluginId, publicPath }) => [pluginId, publicPath])
      ),
    });

    const body = renderTemplate({
      colorMode,
      themeTagName,
      jsDependencyPaths,
      publicPathMap,
      pluginIdsToLoad: ['core', ...bundlePaths.keys()],
      cdn,
      useHMR,
    });

    const hash = createHash('sha256');
    hash.update(body);
    const etag = hash.digest('hex');

    return {
      body,
      etag,
    };
  };
};
