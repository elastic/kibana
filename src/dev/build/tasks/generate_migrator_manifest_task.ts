/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Task } from '../lib';
import { copy, exec } from '../lib';

export const MIGRATOR_MANIFEST_PATH_SEGMENTS = [
  'config_defaults',
  'migrator-manifest.json',
] as const;

export const GenerateMigratorManifest: Task = {
  description: 'Generating Saved Objects migrator manifest for serverless builds',

  async run(config, log, build) {
    const serverlessPlatforms = config
      .getTargetPlatforms()
      .filter((platform) => platform.isServerless());
    if (serverlessPlatforms.length === 0) {
      log.info('No serverless platform targeted, skipping migrator manifest generation');
      return;
    }

    const [firstPlatform, ...otherPlatforms] = serverlessPlatforms;
    const firstManifestPath = build.resolvePathForPlatform(
      firstPlatform,
      ...MIGRATOR_MANIFEST_PATH_SEGMENTS
    );

    await exec(
      log,
      process.execPath,
      [
        config.resolveFromRepo('scripts/generate_migrator_manifest.js'),
        '--output',
        firstManifestPath,
        '--commit-sha',
        config.getBuildSha(),
      ],
      { cwd: config.resolveFromRepo() }
    );

    for (const platform of otherPlatforms) {
      await copy(
        firstManifestPath,
        build.resolvePathForPlatform(platform, ...MIGRATOR_MANIFEST_PATH_SEGMENTS)
      );
    }

    log.info(
      `Generated migrator manifest for ${serverlessPlatforms
        .map((platform) => platform.toString())
        .join(', ')}`
    );
  },
};
