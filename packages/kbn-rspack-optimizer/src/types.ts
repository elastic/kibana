/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export interface PluginEntry {
  /** Unique plugin identifier (e.g., 'dashboard', 'discover') */
  id: string;
  /** Package ID for imports (e.g., '@kbn/dashboard-plugin') */
  pkgId: string;
  /** Absolute path to the plugin source directory */
  contextDir: string;
  /**
   * Directories within the plugin that are exposed as public entry points
   * (e.g., ['public', 'common']). Derived from 'public' + manifest
   * plugin.extraPublicDirs.
   *
   * Each target gets a `__kbnBundles__.define('plugin/{id}/{target}', ...)`
   * registration in the generated entry. All targets for the same plugin
   * share a `webpackChunkName` magic comment so rspack merges them into
   * a single chunk, avoiding near-empty secondary chunks.
   *
   * External/third-party plugins rely on
   * `__kbnBundles__.get('plugin/{id}/{target}')` for non-public dirs,
   * and the cross-plugin externals validation in external builds verifies
   * imports against these declared targets.
   */
  targets: string[];
  /** Plugin IDs this plugin depends on (from manifest `plugin.requiredPlugins`). */
  requiredPlugins: string[];
  /** Bundle IDs this plugin depends on (from manifest `plugin.requiredBundles`). */
  requiredBundles: string[];
  /** Whether the plugin loads on anonymous pages (from manifest `plugin.enabledOnAnonymousPages`). */
  enabledOnAnonymousPages?: boolean;
  /** Path to kibana.jsonc manifest */
  manifestPath: string;
  /** Bundle type */
  type: 'plugin' | 'entry';
  /** Page load asset size limit in bytes */
  pageLoadAssetSizeLimit?: number;
  /** Whether to ignore metrics for this bundle */
  ignoreMetrics: boolean;
}

export interface ThemeConfig {
  /** Theme tags to build (e.g., ['borealislight', 'borealisdark']) */
  tags: string[];
  /** Path to theme globals */
  globalsPath: string;
}

export interface BundleRemote {
  bundleType: string;
  bundleId: string;
  pkgId: string;
  targets: readonly string[];
}

export type { ThemeTag } from '@kbn/core-ui-settings-common';
