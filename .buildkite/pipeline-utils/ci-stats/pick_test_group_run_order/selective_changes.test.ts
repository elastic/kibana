/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as gitStrategy from '../../affected-packages/strategy_git.ts';
import * as moon from '../../affected-packages/strategy_moon.ts';

let mockRepoRoot: string;
jest.mock('../../get_kibana_dir.ts', () => ({ getKibanaDir: () => mockRepoRoot }));
jest.mock('../../utils.ts', () => ({ getKibanaDir: () => mockRepoRoot }));

import { resolveSelectiveTestingChanges, type SelectionBaseKind } from './selective_changes.ts';

const resolveJestChanges = (base: string | undefined, kind: SelectionBaseKind) =>
  resolveSelectiveTestingChanges(base, kind, { jest: true, ftr: false }).jestChanges;

const resolveFtrChanges = (base: string, kind: SelectionBaseKind) =>
  resolveSelectiveTestingChanges(base, kind, { jest: false, ftr: true }).ftrChanges;

const git = (...args: string[]): string =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: mockRepoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const commitFile = (file: string): string => {
  writeFileSync(join(mockRepoRoot, file), file);
  git('add', file);
  git('commit', '-m', file);
  return git('rev-parse', 'HEAD');
};

describe('resolveSelectiveTestingChanges', () => {
  let originalBase: string;
  let groupBase: string;
  let groupHead: string;

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    mockRepoRoot = mkdtempSync(join(tmpdir(), 'selective-changes-'));
    git('init', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    originalBase = commitFile('README.md');
    groupBase = commitFile('package.json');
    commitFile('first.ts');
    groupHead = commitFile('second.ts');
    git('checkout', '--detach', groupHead);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(mockRepoRoot, { recursive: true, force: true });
  });

  it.each(['pr', 'merge-queue', 'on-merge'] as const)(
    'uses only Moon to list FTR changes for %s',
    (kind) => {
      const list = jest.spyOn(gitStrategy, 'listChangedFiles');
      const files = ['first.ts', 'renamed.test.ts'];
      const query = jest.spyOn(moon, 'queryMoonChangedFiles').mockReturnValue(files);
      expect(resolveFtrChanges(groupBase, kind)).toEqual(files);
      expect(query).toHaveBeenCalledWith(groupBase, groupHead);
      expect(list).not.toHaveBeenCalled();
    }
  );

  it('keeps the two file lists independent when both runners are enabled', () => {
    jest.spyOn(moon, 'queryMoonChangedFiles').mockReturnValue(['from-moon.ts']);
    expect(resolveSelectiveTestingChanges(groupBase, 'pr', { jest: true, ftr: true })).toEqual({
      jestChanges: ['first.ts', 'second.ts'],
      ftrChanges: ['from-moon.ts'],
    });
  });

  it('keeps full FTR coverage without falling back to Git when Moon fails', () => {
    const list = jest.spyOn(gitStrategy, 'listChangedFiles');
    jest.spyOn(moon, 'queryMoonChangedFiles').mockImplementation(() => {
      throw new Error('Moon timeout');
    });
    expect(resolveFtrChanges(groupBase, 'pr')).toBeNull();
    expect(list).not.toHaveBeenCalled();
  });

  it('keeps the entire pinned group but excludes earlier queued changes as main advances', () => {
    git('update-ref', 'refs/heads/main', originalBase);
    expect(resolveJestChanges(groupBase, 'merge-queue')).toEqual(['first.ts', 'second.ts']);
    git('update-ref', 'refs/heads/main', groupHead);
    expect(resolveJestChanges(groupBase, 'merge-queue')).toEqual(['first.ts', 'second.ts']);
    expect(console.log).toHaveBeenCalledWith(
      `Selective testing comparison: base=${groupBase} head=${groupHead} jestChanges=2 ftrChanges=n/a`
    );
  });

  it.each([
    [undefined, 'BUILDKITE_MERGE_QUEUE_BASE_COMMIT is not set'],
    ['main', 'BUILDKITE_MERGE_QUEUE_BASE_COMMIT must be a full commit SHA'],
  ])('fails for a missing or invalid pinned base (%s)', (base, message) => {
    expect(() => resolveJestChanges(base, 'merge-queue')).toThrow(message);
  });

  it.each(['merge-queue', 'on-merge', 'pr'] as const)(
    'propagates Git lookup failures (%s)',
    (kind) => {
      expect(() => resolveJestChanges('f'.repeat(40), kind)).toThrow(
        'Command failed: git rev-parse'
      );
    }
  );

  it.each(['merge-queue', 'on-merge', 'pr'] as const)(
    'propagates changed-file detection failures (%s)',
    (kind) => {
      jest.spyOn(gitStrategy, 'listChangedFiles').mockImplementationOnce(() => {
        throw new Error('git diff failed');
      });
      expect(() => resolveJestChanges(groupBase, kind)).toThrow('git diff failed');
    }
  );

  it('rejects a pinned base on a divergent branch instead of widening the range', () => {
    git('checkout', '--detach', originalBase);
    const divergentBase = commitFile('unrelated.ts');
    git('checkout', '--detach', groupHead);

    expect(() => resolveJestChanges(divergentBase, 'merge-queue')).toThrow(
      `${divergentBase} is not an ancestor of HEAD=${groupHead}`
    );
  });

  it('uses the pinned on-merge base and rejects non-ancestors', () => {
    expect(resolveJestChanges(groupBase, 'on-merge')).toEqual(['first.ts', 'second.ts']);

    git('checkout', '--detach', originalBase);
    const divergentBase = commitFile('unrelated.ts');
    git('checkout', '--detach', groupHead);
    expect(() => resolveJestChanges(divergentBase, 'on-merge')).toThrow(
      `on-merge-selection base=${divergentBase} is not an ancestor of HEAD=${groupHead}`
    );
    expect(() => resolveJestChanges('main', 'on-merge')).toThrow(
      'on-merge-selection base must be a full commit SHA'
    );
  });

  it('continues resolving a common ancestor for PR comparisons and logs the actual base', () => {
    git('checkout', '--detach', originalBase);
    const divergentBase = commitFile('unrelated.ts');
    git('checkout', '--detach', groupHead);

    expect(resolveJestChanges(divergentBase, 'pr')).toEqual([
      'first.ts',
      'package.json',
      'second.ts',
    ]);
    expect(console.log).toHaveBeenCalledWith(
      `Selective testing comparison: base=${originalBase} head=${groupHead} jestChanges=3 ftrChanges=n/a`
    );
  });
});
