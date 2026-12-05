/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from '@kbn/repo-info';

const PLUGIN = 'x-pack/platform/plugins/shared/isomer/';

/** What brings the chart engine into the process that loads it. */
const ENGINES = ['@elastic/charts/headless', '@elastic/isomer-charts-elastic'];

/** The only code that may load it: the render process's own modules. */
const RENDER_PROCESS = `${PLUGIN}server/render_host/child/`;

// `from '…'`, `import '…'`, `import('…')`, `require('…')` and `require.resolve('…')`, on one line.
const loading = (specifiers: string[]) =>
  `(from|import|require|resolve)[ (]*['"\`][^'"\`]*(${specifiers
    .map((specifier) => specifier.replace(/[.\/]/g, '\\$&'))
    .join('|')})`;

const grep = (pattern: string, roots: string[]): string[] => {
  const paths = roots.flatMap((root) => ['ts', 'tsx', 'js'].map((ext) => `${root}**/*.${ext}`));
  try {
    return execFileSync('git', ['grep', '--untracked', '-n', '-E', pattern, '--', ...paths], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
      .split('\n')
      .filter(Boolean);
  } catch (error) {
    // `git grep` exits 1 when nothing matches.
    if ((error as { status?: number }).status === 1) {
      return [];
    }
    throw error;
  }
};

const outside = (lines: string[]) => lines.filter((line) => !line.startsWith(RENDER_PROCESS));

describe("Kibana's own process", () => {
  it('loads no chart engine: only the render process imports it', () => {
    const lines = grep(loading(ENGINES), ['src/', 'x-pack/', 'packages/']);
    // The render process's own imports prove the search finds an import when there is one.
    expect(outside(lines).length).toBeLessThan(lines.length);
    expect(outside(lines)).toEqual([]);
  });

  it("imports none of the render process's modules: it forks them", () => {
    expect(outside(grep(loading(['child/']), [PLUGIN]))).toEqual([]);
  });
});
