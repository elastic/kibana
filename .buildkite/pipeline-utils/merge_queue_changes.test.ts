/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { git } from './git.ts';
import { getMergeQueueChanges } from './merge_queue_changes.ts';

jest.mock('./git.ts', () => ({
  ...jest.requireActual('./git.ts'),
  git: jest.fn(),
}));

const mockGit = git as jest.MockedFunction<typeof git>;
const BASE = 'a'.repeat(40);

describe('getMergeQueueChanges', () => {
  const originalBase = process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT;

  beforeEach(() => {
    mockGit.mockReset();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT = BASE;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalBase === undefined) {
      delete process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT;
    } else {
      process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT = originalBase;
    }
  });

  it('returns null when BUILDKITE_MERGE_QUEUE_BASE_COMMIT is unset', async () => {
    delete process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT;

    await expect(getMergeQueueChanges()).resolves.toBeNull();
    expect(mockGit).not.toHaveBeenCalled();
  });

  it('returns null when the base is not a full SHA', async () => {
    process.env.BUILDKITE_MERGE_QUEUE_BASE_COMMIT = 'main';

    await expect(getMergeQueueChanges()).resolves.toBeNull();
    expect(mockGit).not.toHaveBeenCalled();
  });

  it('lists both paths of a rename', async () => {
    mockGit.mockImplementation((args) => (args[0] === 'diff' ? 'src/code.ts\ndocs/code.md' : ''));

    await expect(getMergeQueueChanges()).resolves.toEqual([
      { filename: 'src/code.ts' },
      { filename: 'docs/code.md' },
    ]);
    expect(mockGit).toHaveBeenCalledWith(['diff', '--name-only', '--no-renames', BASE, 'HEAD']);
  });

  it('returns [] for an empty diff', async () => {
    mockGit.mockReturnValue('');

    await expect(getMergeQueueChanges()).resolves.toEqual([]);
  });

  it('fetches the base once when it is not in the checkout, then lists the diff', async () => {
    mockGit.mockImplementation((args) => {
      if (args[0] === 'cat-file') {
        throw new Error('fatal: Not a valid object name');
      }
      return args[0] === 'diff' ? 'README.md' : '';
    });

    await expect(getMergeQueueChanges()).resolves.toEqual([{ filename: 'README.md' }]);
    expect(mockGit.mock.calls).toEqual([
      [['cat-file', '-e', `${BASE}^{commit}`]],
      [['fetch', '--depth=1', 'origin', BASE]],
      [['diff', '--name-only', '--no-renames', BASE, 'HEAD']],
    ]);
  });

  it('returns null when the base cannot be fetched', async () => {
    mockGit.mockImplementation((args) => {
      if (args[0] === 'cat-file' || args[0] === 'fetch') {
        throw new Error('fatal: remote error');
      }
      return '';
    });

    await expect(getMergeQueueChanges()).resolves.toBeNull();
    expect(mockGit.mock.calls.filter(([args]) => args[0] === 'fetch')).toHaveLength(1);
    expect(mockGit.mock.calls.some(([args]) => args[0] === 'diff')).toBe(false);
  });

  it('returns null when git diff throws', async () => {
    mockGit.mockImplementation((args) => {
      if (args[0] === 'diff') {
        throw new Error('fatal: bad revision');
      }
      return '';
    });

    await expect(getMergeQueueChanges()).resolves.toBeNull();
  });
});
