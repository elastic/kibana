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
import { formatProjectNotFoundMessage } from './project_not_found_message';

describe('formatProjectNotFoundMessage', () => {
  it('points absolute .buildkite paths at the .buildkite workspace typecheck', () => {
    const message = formatProjectNotFoundMessage(Path.join(REPO_ROOT, '.buildkite/tsconfig.json'));
    expect(message).toContain('npm run typecheck');
  });

  it('points relative .buildkite paths at the .buildkite workspace typecheck', () => {
    expect(formatProjectNotFoundMessage('.buildkite/tsconfig.json')).toContain('npm run typecheck');
  });

  it('keeps the plain message for other paths', () => {
    const projectPath = Path.join(REPO_ROOT, 'src/core/tsconfig.json');
    expect(formatProjectNotFoundMessage(projectPath)).toBe(
      `Could not find a TypeScript project at '${projectPath}'.`
    );
  });

  it('does not match directories that merely start with .buildkite', () => {
    expect(formatProjectNotFoundMessage('.buildkite-other/tsconfig.json')).not.toContain(
      'npm run typecheck'
    );
  });
});
