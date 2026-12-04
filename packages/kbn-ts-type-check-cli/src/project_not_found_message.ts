/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import { REPO_ROOT } from '@kbn/repo-info';

/** Builds the error for an unknown `--project`, pointing `.buildkite/` targets at their own workspace. */
export const formatProjectNotFoundMessage = (projectPath: string): string => {
  const base = `Could not find a TypeScript project at '${projectPath}'.`;
  const relative = Path.relative(REPO_ROOT, Path.resolve(REPO_ROOT, projectPath));
  const [firstSegment] = relative.split(Path.sep);
  if (firstSegment !== '.buildkite') {
    return base;
  }
  return `${base} .buildkite/ is a separate workspace that scripts/type_check does not cover; run \`npm run typecheck\` from inside .buildkite/ instead.`;
};
