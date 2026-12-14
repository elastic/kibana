/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import Fsp from 'fs/promises';

import { globby } from 'globby';
import { REPO_ROOT } from '@kbn/repo-info';
import { getPackages } from '@kbn/repo-packages';

import type { Task } from '../lib';

/**
 * Strings that only occur in dev-only pilot code loaded behind a
 * `process.env.NODE_ENV !== 'production'` dynamic `import()` from a shipped
 * plugin. If any of them survives into a bundle, the guard has been bypassed
 * (for example by a static import hoisted out of the guarded branch). Keep
 * this list to strings that cannot occur in shipped code by coincidence.
 *
 * Discover's WebMCP pilot: src/platform/plugins/shared/discover/public/webmcp/
 * (see src/platform/plugins/shared/webmcp/research/ENGINEERING_PLAN.md, V2).
 */
export const DEV_ONLY_BUNDLE_MARKERS = [
  'discover_get_experiment_state',
  'discover_run_fixture_query',
  'register_discover_tools',
  'webmcp_fixture',
];

export const BUNDLES_DIR = 'target/public/bundles';

export async function findDevOnlyPackagesInBuild(
  repoRoot: string,
  resolveBuildPath: (...paths: string[]) => string
): Promise<string[]> {
  const present: string[] = [];
  for (const pkg of getPackages(repoRoot)) {
    if (!pkg.isDevOnly()) continue;
    const installed = resolveBuildPath('node_modules', pkg.name);
    const inSource = resolveBuildPath(pkg.normalizedRepoRelativeDir);
    for (const dir of [installed, inSource]) {
      if (await exists(dir)) present.push(Path.relative(resolveBuildPath(), dir));
    }
  }
  return present;
}

export async function findDevOnlyMarkersInBundles(
  bundlesDir: string,
  markers: string[] = DEV_ONLY_BUNDLE_MARKERS
): Promise<Array<{ file: string; marker: string }>> {
  const hits: Array<{ file: string; marker: string }> = [];
  const files = await globby(['**/*.js'], { cwd: bundlesDir, absolute: true });
  for (const file of files) {
    const content = await Fsp.readFile(file, 'utf8');
    for (const marker of markers) {
      if (content.includes(marker)) {
        hits.push({ file: Path.relative(bundlesDir, file), marker });
      }
    }
  }
  return hits;
}

async function exists(path: string) {
  try {
    await Fsp.access(path);
    return true;
  } catch {
    return false;
  }
}

export const AssertNoDevOnlyPlugins: Task = {
  description: 'Verify that no devOnly plugin or dev-only pilot code is baked into the build',

  async run(config, log, build) {
    const resolveBuildPath = (...paths: string[]) => build.resolvePath(...paths);

    const packages = await findDevOnlyPackagesInBuild(REPO_ROOT, resolveBuildPath);
    if (packages.length) {
      throw new Error(
        `devOnly packages must not be part of the build, found: ${packages.join(', ')}`
      );
    }

    const bundlesDir = build.resolvePath(BUNDLES_DIR);
    const hits = await findDevOnlyMarkersInBundles(bundlesDir);
    if (hits.length) {
      throw new Error(
        `dev-only pilot code must not be part of the built bundles, found: ${hits
          .map((h) => `${h.marker} in ${h.file}`)
          .join(', ')}`
      );
    }

    log.info('no devOnly packages or dev-only bundle markers found in the build');
  },
};
