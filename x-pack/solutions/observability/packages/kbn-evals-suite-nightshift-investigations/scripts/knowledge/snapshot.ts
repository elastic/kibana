/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdirSync, realpathSync, writeFileSync } from 'fs';
import { dirname, join, relative, resolve, sep } from 'path';
import type { Client } from '@elastic/elasticsearch';
import { REPO_ROOT } from '@kbn/repo-info';
import { captureKnowledge, snapshotFile } from '../../src/knowledge/restore_knowledge';

/** Only create new private output under a pre-existing directory outside this worktree. */
export const assertExternalOutput = (path: string): void => {
  const parent = relative(realpathSync(REPO_ROOT), realpathSync(dirname(resolve(path))));
  if (parent !== '..' && !parent.startsWith(`..${sep}`)) {
    throw new Error('Write knowledge artifacts outside the repository');
  }
};

/** Publish the manifest last so that interrupted exports cannot be restored. */
export const snapshotKnowledge = async ({
  source,
  spaceId,
  dir,
}: {
  source: Client;
  spaceId: string;
  dir: string;
}): Promise<string> => {
  assertExternalOutput(dir);
  mkdirSync(dir, { mode: 0o700 });
  const { manifest, files } = await captureKnowledge({ source, spaceId });
  for (const [system, jsonl] of files) {
    writeFileSync(snapshotFile(dir, system), jsonl, { flag: 'wx', mode: 0o600 });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 });
  return manifest.capturedAt;
};
