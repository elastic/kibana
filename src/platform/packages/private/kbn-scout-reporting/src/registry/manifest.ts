/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { REPO_ROOT } from '@kbn/repo-info';
import type { TestCase } from '@playwright/test/reporter';
import { globSync } from 'fast-glob';
import path from 'node:path';
import { SCOUT_CONFIG_MANIFEST_PATH_GLOB } from '@kbn/scout-info';
import type { ScoutTestChannel } from '@kbn/scout-info';

export interface ScoutConfigManifest {
  path: string;
  exists: boolean;
  testChannels: ScoutTestChannel[];
  tests: {
    id: string;
    title: string;
    expectedStatus: string;
    tags: string[];
    location: TestCase['location'];
  }[];
}

export const testConfigManifests = {
  findPaths(projectSourceRoot?: string): string[] {
    if (projectSourceRoot) {
      const normalizedRoot = projectSourceRoot.replace(/\\/g, '/').replace(/\/+$/, '');
      const cwd = path.resolve(REPO_ROOT, normalizedRoot);
      const relativeMatches = globSync('**/test/scout*/**/.meta/{api,ui}/*.json', {
        cwd,
        dot: true,
        onlyFiles: true,
      });
      return relativeMatches.map((relPath) => path.posix.join(normalizedRoot, relPath)).sort();
    }

    const pattern = path.join(REPO_ROOT, SCOUT_CONFIG_MANIFEST_PATH_GLOB);
    const configPaths = globSync(pattern, { dot: true, onlyFiles: true });
    return configPaths.map((configPath) => path.relative(REPO_ROOT, configPath)).sort();
  },
};
