/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SharedFailureErrorRow, SharedFailureRow } from './queries';
import type { FlakyTestSharedFailure, FlakyTestSharedFailureError } from './schema';

const groupKey = ({
  pipeline,
  branch,
  owner,
}: Pick<SharedFailureRow, 'pipeline' | 'branch' | 'owner'>) => [pipeline, branch, owner].join('\n');

/**
 * The errors of one shared failure: the rows of its team in its builds, merged per error. A file
 * failing in several builds counts once per build, so `files` is the most in any one build.
 */
const errorsOf = (
  owner: string,
  buildIds: ReadonlySet<string>,
  errors: readonly SharedFailureErrorRow[]
): FlakyTestSharedFailureError[] => {
  const byKey = new Map<string, FlakyTestSharedFailureError>();
  for (const row of errors) {
    if (row.owner !== owner || !buildIds.has(row.buildId)) {
      continue;
    }
    const merged = byKey.get(row.key);
    if (merged) {
      merged.files = Math.max(merged.files, row.files);
      merged.buildIds = [...new Set([...merged.buildIds, row.buildId])].sort();
    } else {
      byKey.set(row.key, {
        key: row.key,
        message: row.message,
        files: row.files,
        buildIds: [row.buildId],
      });
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.files - a.files || b.buildIds.length - a.buildIds.length
  );
};

/**
 * The shared failures, one per pipeline, branch and team, over every build where the team's files
 * failed together; most files first.
 */
export const groupSharedFailures = (
  rows: readonly SharedFailureRow[],
  errors: readonly SharedFailureErrorRow[] = []
): FlakyTestSharedFailure[] => {
  const byGroup = new Map<string, SharedFailureRow[]>();
  for (const row of rows) {
    const key = groupKey(row);
    byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
  }
  return [...byGroup.values()]
    .map((members): FlakyTestSharedFailure => {
      const builds = [...members].sort((a, b) => a.buildNumber - b.buildNumber);
      const { pipeline, branch, owner } = builds[0];
      return {
        pipeline,
        branch,
        owner,
        builds: builds.map(({ buildId, buildNumber, buildUrl, failedAt, filePaths }) => ({
          buildId,
          buildNumber,
          ...(buildUrl ? { buildUrl } : {}),
          failedAt,
          filePaths,
        })),
        filePaths: [...new Set(builds.flatMap(({ filePaths }) => filePaths))].sort(),
        errors: errorsOf(owner, new Set(builds.map(({ buildId }) => buildId)), errors),
      };
    })
    .sort((a, b) => b.filePaths.length - a.filePaths.length);
};

/** Per file, the builds where it failed in a shared failure, which its tests are counted without. */
export const sharedBuildIdsByFile = (
  failures: readonly FlakyTestSharedFailure[]
): Map<string, Set<string>> => {
  const byFile = new Map<string, Set<string>>();
  for (const { builds } of failures) {
    for (const { buildId, filePaths } of builds) {
      for (const filePath of filePaths) {
        const buildIds = byFile.get(filePath) ?? new Set<string>();
        buildIds.add(buildId);
        byFile.set(filePath, buildIds);
      }
    }
  }
  return byFile;
};

/** `appex-qa-stateful-kibana-scout-tests #689, #690 on main: 18 files of elastic/kibana-management` */
export const describeSharedFailure = ({
  pipeline,
  branch,
  owner,
  builds,
  filePaths,
}: FlakyTestSharedFailure): string =>
  `${pipeline} ${builds.map(({ buildNumber }) => `#${buildNumber}`).join(', ')} on ${branch}: ` +
  `${filePaths.length} files of ${owner}`;
