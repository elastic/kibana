/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ChangedFile } from './github/github.ts';
import { FULL_SHA_PATTERN, git } from './git.ts';

const ensureCommit = (sha: string): void => {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`]);
  } catch {
    git(['fetch', '--depth=1', 'origin', sha]);
  }
};

/**
 * Lists the files a merge group changes relative to BUILDKITE_MERGE_QUEUE_BASE_COMMIT.
 * Returns null when the diff cannot be determined and [] when it is empty.
 * Renames are listed as a deletion and an addition, so both paths are reported.
 */
export const getMergeQueueChanges = async (): Promise<ChangedFile[] | null> => {
  const base = process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT;

  if (!base || !FULL_SHA_PATTERN.test(base)) {
    console.warn(
      `BUILDKITE_MERGE_QUEUE_BASE_COMMIT is not a full commit SHA (${base ?? 'unset'}), merge group changes are unknown`
    );
    return null;
  }

  try {
    ensureCommit(base);
    const output = git(['diff', '--name-only', '--no-renames', base, 'HEAD']);

    return output
      .split('\n')
      .filter((line) => line.length > 0)
      .map((filename) => ({ filename }));
  } catch (error) {
    console.warn(`Unable to list merge group changes against ${base}:`, error);
    return null;
  }
};
