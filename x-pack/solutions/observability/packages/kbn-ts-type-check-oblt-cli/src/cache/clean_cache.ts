/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import Fsp from 'fs/promises';
import { asyncForEachWithLimit } from '@kbn/std';

import { ARTIFACTS_STATE_FILE, LOCAL_CACHE_ROOT, SCOPED_ARTIFACTS_STATE_FILE } from './constants';

export async function cleanCache() {
  const { TS_PROJECTS } = await import('@kbn/ts-projects');
  const { cleanupRootRefsConfig } = await import('../tsc/root_refs_config');

  await asyncForEachWithLimit(TS_PROJECTS, 10, async (proj) => {
    await Fsp.rm(Path.resolve(proj.directory, 'target/types'), {
      force: true,
      recursive: true,
    });
  });

  await Fsp.rm(LOCAL_CACHE_ROOT, {
    force: true,
    recursive: true,
  });

  await Promise.all([
    Fsp.rm(ARTIFACTS_STATE_FILE, { force: true }),
    Fsp.rm(SCOPED_ARTIFACTS_STATE_FILE, { force: true }),
  ]);

  await asyncForEachWithLimit(TS_PROJECTS, 10, async (proj) => {
    await Fsp.rm(proj.typeCheckConfigPath, { force: true });
  });

  await cleanupRootRefsConfig();
}
